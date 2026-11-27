import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { managerDeptScope, inManagerScope } from '../../common/utils/manager-scope';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, DataSource, Brackets } from 'typeorm';
import { WorkSchedule } from './entities/work-schedule.entity';
import { ScheduleAssignment } from './entities/schedule-assignment.entity';
import { ShiftType } from './entities/shift-type.entity';
import { User } from '../users/entities/user.entity';
import { CreateScheduleDto } from './dto/create-schedule.dto';
import { UpdateScheduleDto } from './dto/update-schedule.dto';
import { EmailService, ScheduleEmailData } from '../../common/email/email.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    @InjectRepository(WorkSchedule)
    private readonly scheduleRepository: Repository<WorkSchedule>,
    @InjectRepository(ScheduleAssignment)
    private readonly assignmentRepository: Repository<ScheduleAssignment>,
    @InjectRepository(ShiftType)
    private readonly shiftTypeRepository: Repository<ShiftType>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly emailService: EmailService,
    private readonly notificationsService: NotificationsService,
    private dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Managerii cu departamente alocate pot crea/modifica/sterge program doar pentru
   * userii din departamentele lor. Managerii pe "toate departamentele" si adminii nu
   * sunt restrictionati.
   */
  private async assertManagerCanEditUsers(actorId: string | undefined, userIds: string[]) {
    if (!actorId || userIds.length === 0) return;
    const actor = await this.userRepository.findOne({ where: { id: actorId } });
    const scope = managerDeptScope(actor);
    if (!scope) return;
    const users = await this.userRepository.find({ where: { id: In([...new Set(userIds)]) } });
    const outside = users.filter((u) => !inManagerScope(scope, u.departmentId));
    if (outside.length > 0) {
      throw new ForbiddenException(
        `Nu ai acces la departamentul pentru: ${outside.map((u) => u.fullName).join(', ')}`,
      );
    }
  }

  async create(userId: string, createScheduleDto: CreateScheduleDto): Promise<WorkSchedule> {
    await this.assertManagerCanEditUsers(
      userId,
      (createScheduleDto.assignments || []).map((a) => a.userId),
    );
    // Parse monthYear (YYYY-MM) into separate month and year
    const [year, month] = createScheduleDto.monthYear.split('-').map(Number);

    // Generate name from month/year
    const date = new Date(year, month - 1);
    const monthName = date.toLocaleDateString('ro-RO', { month: 'long', year: 'numeric' });
    const name = `Program ${monthName}`;

    // Determine shift pattern from first assignment (default to SHIFT_8H if no assignments)
    let shiftPattern = 'SHIFT_8H';
    if (createScheduleDto.assignments && createScheduleDto.assignments.length > 0) {
      const firstShiftType = await this.shiftTypeRepository.findOne({
        where: { id: createScheduleDto.assignments[0].shiftTypeId },
      });
      if (firstShiftType) {
        shiftPattern = firstShiftType.shiftPattern;
      }
    }

    let savedScheduleId: string;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      // Create schedule
      const schedule = queryRunner.manager.getRepository(WorkSchedule).create({
        name,
        month,
        year,
        shiftPattern,
        departmentId: createScheduleDto.departmentId,
        createdBy: userId,
        status: createScheduleDto.status || 'DRAFT',
      });

      this.logger.log(
        `Creating schedule with status: ${schedule.status} for month: ${month}/${year}`,
      );
      const savedSchedule = await queryRunner.manager.save(schedule);
      savedScheduleId = savedSchedule.id;
      this.logger.log(
        `Schedule created with ID: ${savedSchedule.id}, status: ${savedSchedule.status}`,
      );

      // Create assignments
      if (createScheduleDto.assignments && createScheduleDto.assignments.length > 0) {
        // Remove any existing conflicting assignments (UNIQUE constraint: user_id + shift_date)
        const conflictPairs = createScheduleDto.assignments.map((a) => ({
          userId: a.userId,
          shiftDate: new Date(a.shiftDate).toISOString().split('T')[0],
        }));

        // Group by userId for efficient deletion
        const userDates = new Map<string, string[]>();
        for (const pair of conflictPairs) {
          if (!userDates.has(pair.userId)) {
            userDates.set(pair.userId, []);
          }
          userDates.get(pair.userId)!.push(pair.shiftDate);
        }

        // Delete conflicting assignments from ANY schedule
        for (const [uId, dates] of userDates) {
          if (dates.length > 0) {
            await queryRunner.manager
              .createQueryBuilder()
              .delete()
              .from('schedule_assignments')
              .where('user_id = :userId', { userId: uId })
              .andWhere('shift_date IN (:...dates)', { dates })
              .execute();
          }
        }

        const assignments = await Promise.all(
          createScheduleDto.assignments.map(async (assignmentDto) => {
            const shiftType = await queryRunner.manager.getRepository(ShiftType).findOne({
              where: { id: assignmentDto.shiftTypeId },
            });

            if (!shiftType) {
              throw new NotFoundException(
                `Tipul de tura ${assignmentDto.shiftTypeId} nu a fost gasit`,
              );
            }

            // Normalize shiftDate to YYYY-MM-DD string so PG stores it without TZ conversion
            const shiftDateStr =
              typeof assignmentDto.shiftDate === 'string'
                ? assignmentDto.shiftDate.slice(0, 10)
                : new Date(assignmentDto.shiftDate).toISOString().slice(0, 10);

            return queryRunner.manager.getRepository(ScheduleAssignment).create({
              workScheduleId: savedScheduleId,
              userId: assignmentDto.userId,
              shiftTypeId: assignmentDto.shiftTypeId,
              shiftDate: shiftDateStr as any,
              isRestDay: false,
              notes: assignmentDto.notes,
              workPositionId:
                assignmentDto.workPositionId || '00000000-0000-0000-0000-000000000001', // Default to Dispecerat
            });
          }),
        );

        await queryRunner.manager.save(assignments);
      }

      await queryRunner.commitTransaction();
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      this.logger.error(
        `Schedule create failed for month ${month}/${year}, user ${userId}: ${err?.message || err}`,
        err?.stack,
      );
      // Convert DB constraint errors into user-friendly messages.
      // TypeORM wraps pg errors in QueryFailedError — check both the wrapper and driverError.
      const pgCode = err?.code || err?.driverError?.code;
      const pgDetail = err?.detail || err?.driverError?.detail;
      const pgColumn = err?.column || err?.driverError?.column;
      if (pgCode === '23505') {
        throw new BadRequestException(
          `Exista deja o asignare pentru aceeasi data si utilizator. Detalii: ${pgDetail || err.message}`,
        );
      }
      if (pgCode === '23503') {
        throw new BadRequestException(
          `Referinta invalida (FK constraint): ${pgDetail || err.message}`,
        );
      }
      if (pgCode === '23502') {
        throw new BadRequestException(`Camp obligatoriu lipsa: ${pgColumn || err.message}`);
      }
      // Re-throw with more context if it's a TypeORM/Postgres error
      if (pgCode && err?.message) {
        throw new BadRequestException(`Eroare baza de date (${pgCode}): ${err.message}`);
      }
      throw err;
    } finally {
      await queryRunner.release();
    }

    // Reload + post-save side effects. The transaction already committed, so
    // failures here must NOT propagate as 500. Schedule was saved successfully.
    let finalSchedule: WorkSchedule;
    try {
      finalSchedule = await this.findOne(savedScheduleId);
    } catch (err: any) {
      this.logger.error(
        `Schedule was saved (id=${savedScheduleId}) but reload failed: ${err?.message || err}`,
        err?.stack,
      );
      // Return a minimal schedule object so the client still gets a success response
      return {
        id: savedScheduleId,
        name,
        month,
        year,
        status: createScheduleDto.status || 'DRAFT',
      } as WorkSchedule;
    }

    // Get creator name (best-effort)
    let creatorName = 'Administrator';
    try {
      const creator = await this.userRepository.findOne({ where: { id: userId } });
      creatorName = creator?.fullName || 'Administrator';
    } catch (err: any) {
      this.logger.warn(`Could not fetch creator name: ${err?.message}`);
    }
    const monthYear = `${year}-${String(month).padStart(2, '0')}`;

    // Send in-app notifications to affected employees (fire-and-forget)
    const userIds = [...new Set(finalSchedule.assignments?.map((a) => a.userId) || [])];
    if (userIds.length > 0) {
      this.notificationsService
        .notifyScheduleCreated(userIds, monthYear, creatorName, savedScheduleId)
        .catch((err) => {
          this.logger.error('Failed to send schedule creation notifications:', err);
        });
    }

    // Send email notifications if schedule is approved (admin created it directly)
    if (finalSchedule.status === 'APPROVED') {
      this.sendScheduleNotifications(finalSchedule.id, 'created').catch((err) => {
        this.logger.error('Failed to send schedule creation email notifications:', err);
      });
    }

    // Audit log
    this.auditService
      .log({
        userId,
        action: 'CREATE',
        entity: 'Schedule',
        entityId: savedScheduleId,
        description: `Creat program: ${finalSchedule.name}`,
      })
      .catch((err) => this.logger.warn(`Audit log failed: ${err.message}`));

    return finalSchedule;
  }

  async findAll(filters?: {
    monthYear?: string;
    status?: string;
    departmentId?: string;
    userId?: string;
    userRole?: string;
  }): Promise<WorkSchedule[]> {
    const query = this.scheduleRepository
      .createQueryBuilder('schedule')
      .leftJoinAndSelect('schedule.creator', 'creator')
      .leftJoinAndSelect('schedule.department', 'department')
      .leftJoinAndSelect('schedule.approver', 'approver')
      .leftJoinAndSelect('schedule.assignments', 'assignments')
      .leftJoinAndSelect('assignments.shiftType', 'shiftType')
      .leftJoinAndSelect('assignments.workPosition', 'workPosition')
      .leftJoinAndSelect('assignments.user', 'assignmentUser')
      .orderBy('schedule.createdAt', 'DESC');

    if (filters?.monthYear) {
      const [year, month] = filters.monthYear.split('-').map(Number);
      query.andWhere('schedule.year = :year AND schedule.month = :month', { year, month });
    }

    if (filters?.status) {
      query.andWhere('schedule.status = :status', { status: filters.status });
    }

    if (filters?.departmentId) {
      query.andWhere('schedule.departmentId = :departmentId', {
        departmentId: filters.departmentId,
      });
    }

    // Role-based filtering
    // ADMIN: sees all schedules
    // MANAGER: sees all schedules (needs to manage employees)
    // USER: only sees schedules where they have assignments
    if (filters?.userRole === 'USER' && filters?.userId) {
      // For regular users, only return schedules where they have assignments
      query.andWhere(
        'EXISTS (SELECT 1 FROM schedule_assignments sa WHERE sa.work_schedule_id = schedule.id AND sa.user_id = :userId)',
        { userId: filters.userId },
      );
    }

    // RESURSE_UMANE: vede doar programele care contin useri din departamentele permise
    // (optional doar turele de pe pozitia DISP). Config luata de pe userul HR.
    // Filtrarea propriu-zisa se face in JS dupa fetch (mai robust decat SQL raw).
    let hrAllowedDeptIds: string[] = [];
    let hrOnlyDisp = false;
    if (filters?.userRole === 'RESURSE_UMANE' && filters?.userId) {
      const hrUser = await this.userRepository.findOne({ where: { id: filters.userId } });
      hrAllowedDeptIds = Array.isArray(hrUser?.hrVisibleDepartmentIds)
        ? hrUser.hrVisibleDepartmentIds
        : [];
      hrOnlyDisp = !!hrUser?.hrOnlyDispPosition;

      if (hrAllowedDeptIds.length === 0) {
        return []; // niciun departament permis => nu vede nimic
      }
    }

    // MANAGER cu departamente alocate: vede doar asignarile din departamentele lui
    let managerScope: string[] | null = null;
    if (filters?.userRole === 'MANAGER' && filters?.userId) {
      const mgr = await this.userRepository.findOne({ where: { id: filters.userId } });
      managerScope = managerDeptScope(mgr);
    }

    // Safety cap: limit to 200 schedules max
    query.take(200);

    const schedules = await query.getMany();

    // For regular users, filter assignments to only show their own
    if (filters?.userRole === 'USER' && filters?.userId) {
      return schedules.map((schedule) => {
        schedule.assignments = schedule.assignments.filter((a) => a.userId === filters.userId);
        return schedule;
      });
    }

    // Pentru HR: pastreaza doar asignarile vizibile (departament permis + optional DISP)
    // si elimina programele care nu mai au nicio asignare vizibila.
    if (filters?.userRole === 'RESURSE_UMANE' && filters?.userId) {
      return schedules
        .map((schedule) => {
          schedule.assignments = (schedule.assignments || []).filter((a) => {
            const inDept = !!a.user && hrAllowedDeptIds.includes(a.user.departmentId);
            const dispOk = !hrOnlyDisp || a.workPosition?.shortName === 'DISP';
            return inDept && dispOk;
          });
          return schedule;
        })
        .filter((schedule) => schedule.assignments.length > 0);
    }

    if (managerScope) {
      return schedules
        .map((schedule) => {
          schedule.assignments = (schedule.assignments || []).filter(
            (a) => !!a.user && inManagerScope(managerScope, a.user.departmentId),
          );
          return schedule;
        })
        .filter((schedule) => schedule.assignments.length > 0);
    }

    return schedules;
  }

  async findOne(id: string): Promise<WorkSchedule> {
    const schedule = await this.scheduleRepository.findOne({
      where: { id },
      relations: [
        'creator',
        'department',
        'approver',
        'assignments',
        'assignments.user',
        'assignments.shiftType',
        'assignments.workPosition',
      ],
    });

    if (!schedule) {
      throw new NotFoundException(`Programul ${id} nu a fost gasit`);
    }

    return schedule;
  }

  async update(
    id: string,
    updateScheduleDto: UpdateScheduleDto,
    updaterUserId?: string,
  ): Promise<WorkSchedule> {
    const schedule = await this.findOne(id);
    if (updateScheduleDto.assignments) {
      await this.assertManagerCanEditUsers(
        updaterUserId,
        updateScheduleDto.assignments.map((a) => a.userId),
      );
    }

    // Userii efectiv modificati in acest update (folositi pentru notificari scoped +
    // decizia de "split" a statusului). Programul reincarcat/returnat poate fi altul
    // decat `id` cand facem split (userii editati merg intr-un program dedicat).
    let affectedUserIds: string[] = [];
    let returnScheduleId = id;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      // If assignments are updated, recreate them
      if (updateScheduleDto.assignments) {
        // Valideaza TOATE tipurile de tura INAINTE de a sterge ceva.
        // Anterior, un shiftType lipsa cauza sarirea silentioasa a inserarii (continue)
        // DUPA ce assignment-urile existente ale userului erau deja sterse -> userul
        // disparea complet din program (si pentru el, si pentru colegi). Validam intai,
        // astfel incat tot update-ul sa dea rollback curat in loc sa piarda date.
        const referencedShiftTypeIds = [
          ...new Set(updateScheduleDto.assignments.map((a) => a.shiftTypeId)),
        ];
        const foundShiftTypes = await queryRunner.manager.getRepository(ShiftType).find({
          where: { id: In(referencedShiftTypeIds) },
        });
        const shiftTypeIdSet = new Set(foundShiftTypes.map((st) => st.id));
        const missingShiftTypeIds = referencedShiftTypeIds.filter(
          (stId) => !shiftTypeIdSet.has(stId),
        );
        if (missingShiftTypeIds.length > 0) {
          throw new BadRequestException(
            `Tipuri de tura inexistente, programul nu a fost modificat: ${missingShiftTypeIds.join(', ')}`,
          );
        }

        // Get the unique user IDs being updated
        affectedUserIds = [...new Set(updateScheduleDto.assignments.map((a) => a.userId))];

        // Un WorkSchedule este PARTAJAT intre mai multi angajati, dar statusul
        // (DRAFT/PENDING_APPROVAL/APPROVED) este per-program. Daca schimbam statusul
        // programului partajat cand editam DOAR un subset de useri, ii taram si pe colegii
        // nemodificati in acea stare (bug raportat: dupa editarea lui Mudura si trimiterea
        // spre aprobare, Vartolomei Raul aparea "Asteapta aprobare" desi nu a fost atins).
        // Solutie: cand se cere o schimbare de status care ar afecta si alti useri, mutam
        // asignarile userilor editati intr-un program dedicat care poarta noul status, si
        // lasam programul partajat (cu colegii) complet neatins.
        const requestedStatus = updateScheduleDto.status;
        const otherUsersPresent = (schedule.assignments || []).some(
          (a) => !affectedUserIds.includes(a.userId),
        );
        const needSplit =
          !!requestedStatus &&
          affectedUserIds.length > 0 &&
          requestedStatus !== schedule.status &&
          otherUsersPresent;

        let targetScheduleId = id;
        if (needSplit) {
          const newSchedule = queryRunner.manager.getRepository(WorkSchedule).create({
            name: schedule.name,
            month: schedule.month,
            year: schedule.year,
            shiftPattern: schedule.shiftPattern,
            departmentId: schedule.departmentId,
            createdBy: updaterUserId || schedule.createdBy,
            status: requestedStatus,
          });
          const savedNew = await queryRunner.manager.save(newSchedule);
          targetScheduleId = savedNew.id;
          returnScheduleId = savedNew.id;
          this.logger.log(
            `Split edit: users [${affectedUserIds.join(', ')}] -> program nou ${savedNew.id} (status ${requestedStatus}); programul partajat ${id} (${schedule.status}) ramane neatins pentru colegi`,
          );
        } else if (requestedStatus) {
          schedule.status = requestedStatus;
          await queryRunner.manager.save(schedule);
          this.logger.log(`Schedule ${id} status updated to: ${requestedStatus}`);
        }

        // Delete ONLY the affected users' assignments (not all assignments in the schedule!)
        // This prevents wiping other users' data when bulk-saving user by user
        for (const affectedUserId of affectedUserIds) {
          // Delete from the ORIGINAL schedule (their previous rows live here)
          await queryRunner.manager
            .createQueryBuilder()
            .delete()
            .from('schedule_assignments')
            .where('work_schedule_id = :scheduleId', { scheduleId: id })
            .andWhere('user_id = :userId', { userId: affectedUserId })
            .execute();

          // Sterge TOATE asignarile userului din aceeasi luna, din ORICE program.
          // Editorul (CreateSchedulePage / BulkSchedulePage) trimite intotdeauna luna
          // completa a userului, deci tot ce nu e in DTO trebuie sa dispara.
          // Anterior stergeam doar datele prezente in DTO: o zi pusa pe "liber" (absenta din
          // DTO) ramanea cu tura veche daca acea tura statea in ALT program al lunii (ex.
          // dupa un split anterior). Bug raportat: Lit Alexandru — duminica 15 nu devenea
          // libera, iar userul aparea "Aprobat" in loc de "Asteapta aprobare".
          const monthStart = `${schedule.year}-${String(schedule.month).padStart(2, '0')}-01`;
          const monthEndDate = new Date(Date.UTC(schedule.year, schedule.month, 0));
          const monthEnd = monthEndDate.toISOString().slice(0, 10);
          await queryRunner.manager
            .createQueryBuilder()
            .delete()
            .from('schedule_assignments')
            .where('user_id = :userId', { userId: affectedUserId })
            .andWhere('shift_date BETWEEN :monthStart AND :monthEnd', { monthStart, monthEnd })
            .execute();

          // Si datele din DTO din afara lunii programului (siguranta pentru UNIQUE
          // user_id + shift_date)
          const userDates = updateScheduleDto.assignments
            .filter((a) => a.userId === affectedUserId)
            .map((a) => new Date(a.shiftDate).toISOString().split('T')[0])
            .filter((d) => d < monthStart || d > monthEnd);

          if (userDates.length > 0) {
            await queryRunner.manager
              .createQueryBuilder()
              .delete()
              .from('schedule_assignments')
              .where('user_id = :userId', { userId: affectedUserId })
              .andWhere('shift_date IN (:...dates)', { dates: userDates })
              .execute();
          }
        }

        // Create new assignments into the TARGET schedule (shared one, or the dedicated
        // split schedule). Toate shiftTypeIds au fost validate mai sus, deci nu sarim nimic.
        for (const assignmentDto of updateScheduleDto.assignments) {
          // Normalize shiftDate to YYYY-MM-DD string so PG stores it without TZ conversion
          const shiftDateStr =
            typeof assignmentDto.shiftDate === 'string'
              ? assignmentDto.shiftDate.slice(0, 10)
              : new Date(assignmentDto.shiftDate).toISOString().slice(0, 10);

          await queryRunner.manager
            .createQueryBuilder()
            .insert()
            .into('schedule_assignments')
            .values({
              workScheduleId: targetScheduleId,
              userId: assignmentDto.userId,
              shiftTypeId: assignmentDto.shiftTypeId,
              shiftDate: shiftDateStr,
              isRestDay: false,
              notes: assignmentDto.notes || null,
              workPositionId:
                assignmentDto.workPositionId || '00000000-0000-0000-0000-000000000001',
            })
            .execute();
        }

        // Curata programele ramase COMPLET goale pentru aceasta luna (ex: un program
        // partajat din care s-au mutat toti userii, sau resturi mai vechi). Un program gol
        // cu status PENDING_APPROVAL ar aparea altfel ca o cerere de aprobare "fantoma".
        await queryRunner.manager.query(
          `DELETE FROM work_schedules ws
           WHERE ws.month = $1 AND ws.year = $2
             AND NOT EXISTS (
               SELECT 1 FROM schedule_assignments sa WHERE sa.work_schedule_id = ws.id
             )`,
          [schedule.month, schedule.year],
        );
      } else if (updateScheduleDto.status) {
        // Doar schimbare de status, fara asignari -> aplica pe program direct
        schedule.status = updateScheduleDto.status;
        await queryRunner.manager.save(schedule);
        this.logger.log(`Schedule ${id} status updated to: ${updateScheduleDto.status}`);
      } else {
        // Only save schedule if nothing else changed
        await queryRunner.manager.save(schedule);
      }

      await queryRunner.commitTransaction();
    } catch (err: any) {
      await queryRunner.rollbackTransaction();
      this.logger.error(`Schedule update failed for ${id}: ${err?.message || err}`, err?.stack);
      // Convert DB constraint errors into user-friendly messages
      if (err?.code === '23505') {
        throw new BadRequestException(
          `Exista deja o asignare pentru aceeasi data si utilizator. Detalii: ${err.detail || err.message}`,
        );
      }
      if (err?.code === '23503') {
        throw new BadRequestException(
          `Referinta invalida (FK constraint): ${err.detail || err.message}`,
        );
      }
      if (err?.code === '23502') {
        throw new BadRequestException(`Camp obligatoriu lipsa: ${err.column || err.message}`);
      }
      if (err?.code && err?.message) {
        throw new BadRequestException(`Eroare baza de date (${err.code}): ${err.message}`);
      }
      throw err;
    } finally {
      await queryRunner.release();
    }

    // Reload schedule. Transaction already committed — failures here MUST NOT propagate as 500.
    let updatedSchedule: WorkSchedule;
    try {
      updatedSchedule = await this.findOne(returnScheduleId);
    } catch (err: any) {
      this.logger.error(
        `Schedule was updated (id=${returnScheduleId}) but reload failed: ${err?.message || err}`,
        err?.stack,
      );
      return { id: returnScheduleId, status: updateScheduleDto.status || 'DRAFT' } as WorkSchedule;
    }

    // Send notifications OUTSIDE the transaction (best-effort)
    if (updateScheduleDto.assignments) {
      try {
        const monthYear = `${updatedSchedule.year}-${String(updatedSchedule.month).padStart(2, '0')}`;
        // Notifica DOAR userii efectiv modificati, nu toti colegii din programul partajat.
        // (Anterior se notificau toti userii din program -> colegi nemodificati primeau
        // "Program actualizat"/cerere de aprobare desi programul lor nu s-a schimbat.)
        const userIds =
          affectedUserIds.length > 0
            ? affectedUserIds
            : [...new Set(updatedSchedule.assignments?.map((a) => a.userId) || [])];
        if (userIds.length > 0) {
          let updaterName = 'Administrator';
          if (updaterUserId) {
            const updater = await this.userRepository.findOne({ where: { id: updaterUserId } });
            updaterName = updater?.fullName || 'Administrator';
          }
          this.notificationsService
            .notifyScheduleUpdated(userIds, monthYear, updaterName, returnScheduleId)
            .catch((err) => {
              this.logger.error('Failed to send schedule update notifications:', err);
            });
        }

        if (updatedSchedule.status === 'APPROVED') {
          this.sendScheduleNotifications(
            updatedSchedule.id,
            'updated',
            undefined,
            affectedUserIds.length > 0 ? affectedUserIds : undefined,
          ).catch((err) => {
            this.logger.error('Failed to send schedule update email notifications:', err);
          });
        }
      } catch (err: any) {
        this.logger.warn(`Post-update side effects failed (schedule still saved): ${err?.message}`);
      }
    }

    return updatedSchedule;
  }

  async approve(id: string, userId: string, notes?: string): Promise<WorkSchedule> {
    const schedule = await this.findOne(id);

    if (schedule.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Programul nu este in asteptarea aprobarii');
    }

    // Get approver name
    const approver = await this.userRepository.findOne({ where: { id: userId } });
    const approverName = approver?.fullName || 'Admin';

    // Note: Admin can approve even with labor law violations
    // The frontend will show violations and ask for confirmation
    schedule.status = 'APPROVED';
    schedule.approvedByAdmin = userId;
    schedule.approvedAt = new Date();

    await this.scheduleRepository.save(schedule);
    const approvedSchedule = await this.findOne(id);

    const monthYear = `${approvedSchedule.year}-${String(approvedSchedule.month).padStart(2, '0')}`;

    // Send in-app notifications to affected employees
    const userIds = [...new Set(approvedSchedule.assignments.map((a) => a.userId))];
    for (const affectedUserId of userIds) {
      this.notificationsService
        .notifyScheduleApproved(affectedUserId, monthYear, approverName, id)
        .catch((err) => {
          this.logger.error(`Failed to send approval notification to ${affectedUserId}:`, err);
        });
    }

    // Send email notifications to affected employees
    this.sendScheduleNotifications(approvedSchedule.id, 'approved').catch((err) => {
      this.logger.error('Failed to send schedule approval notifications:', err);
    });

    // Audit log
    this.auditService
      .log({
        userId,
        action: 'UPDATE',
        entity: 'Schedule',
        entityId: id,
        description: `Aprobat program: ${approvedSchedule.name}`,
        changes: { status: { old: 'PENDING_APPROVAL', new: 'APPROVED' } },
      })
      .catch((err) => this.logger.warn(`Audit log failed: ${err.message}`));

    return approvedSchedule;
  }

  async reject(id: string, userId: string, reason: string): Promise<WorkSchedule> {
    const schedule = await this.findOne(id);

    if (schedule.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Doar programele in asteptarea aprobarii pot fi respinse');
    }

    // Get rejector name
    const rejector = await this.userRepository.findOne({ where: { id: userId } });
    const rejectorName = rejector?.fullName || 'Admin';

    schedule.status = 'REJECTED';
    schedule.rejectionReason = reason;

    await this.scheduleRepository.save(schedule);
    const rejectedSchedule = await this.findOne(id);

    const monthYear = `${rejectedSchedule.year}-${String(rejectedSchedule.month).padStart(2, '0')}`;

    // Send in-app notifications to affected employees
    const userIds = [...new Set(rejectedSchedule.assignments.map((a) => a.userId))];
    for (const affectedUserId of userIds) {
      this.notificationsService
        .notifyScheduleRejected(affectedUserId, monthYear, reason, rejectorName, id)
        .catch((err) => {
          this.logger.error(`Failed to send rejection notification to ${affectedUserId}:`, err);
        });
    }

    // Send email notifications to affected employees about rejection
    this.sendScheduleNotifications(rejectedSchedule.id, 'rejected', reason).catch((err) => {
      this.logger.error('Failed to send schedule rejection notifications:', err);
    });

    return rejectedSchedule;
  }

  async submitForApproval(id: string): Promise<WorkSchedule> {
    const schedule = await this.findOne(id);

    if (schedule.status !== 'DRAFT') {
      throw new BadRequestException('Doar programele in starea draft pot fi trimise spre aprobare');
    }

    // Validate labor law
    const validation = await this.validateLaborLaw(id);

    if (validation.criticalViolations && validation.criticalViolations.length > 0) {
      throw new BadRequestException(
        'Nu se poate trimite programul cu incalcari critice ale legislatiei muncii',
      );
    }

    schedule.status = 'PENDING_APPROVAL';
    await this.scheduleRepository.save(schedule);

    return this.findOne(id);
  }

  async clone(
    sourceId: string,
    userId: string,
    targetMonth: number,
    targetYear: number,
    targetName?: string,
  ): Promise<WorkSchedule> {
    // Get the source schedule with all assignments
    const sourceSchedule = await this.scheduleRepository.findOne({
      where: { id: sourceId },
      relations: ['assignments', 'assignments.user'],
    });

    if (!sourceSchedule) {
      throw new NotFoundException('Programul sursa nu a fost gasit');
    }

    // Validate target month and year
    if (targetMonth < 1 || targetMonth > 12) {
      throw new BadRequestException('Luna trebuie sa fie intre 1 si 12');
    }

    if (targetYear < 2024 || targetYear > 2100) {
      throw new BadRequestException('An invalid');
    }

    // Check if a schedule already exists for this month/year/department
    const existingSchedule = await this.scheduleRepository.findOne({
      where: {
        month: targetMonth,
        year: targetYear,
        departmentId: sourceSchedule.departmentId,
      },
    });

    if (existingSchedule) {
      throw new BadRequestException(
        `A schedule already exists for ${targetYear}-${String(targetMonth).padStart(2, '0')} in this department`,
      );
    }

    // Generate name for the new schedule
    const date = new Date(targetYear, targetMonth - 1);
    const monthName = date.toLocaleDateString('ro-RO', { month: 'long', year: 'numeric' });
    const name = targetName || `Program ${monthName} (Cloned)`;

    let savedScheduleId: string;

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      // Create the new schedule
      const newSchedule = queryRunner.manager.getRepository(WorkSchedule).create({
        name,
        month: targetMonth,
        year: targetYear,
        shiftPattern: sourceSchedule.shiftPattern,
        departmentId: sourceSchedule.departmentId,
        createdBy: userId,
        status: 'DRAFT',
      });

      const savedSchedule = await queryRunner.manager.save(newSchedule);
      savedScheduleId = savedSchedule.id;

      // Calculate day difference between source and target months
      const daysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();

      // Clone assignments, adjusting dates to the target month
      const newAssignments: ScheduleAssignment[] = [];
      for (const assignment of sourceSchedule.assignments) {
        const sourceShiftDate = new Date(assignment.shiftDate);
        const dayOfMonth = sourceShiftDate.getDate();

        // Only clone if the day exists in target month (e.g., Feb 31 doesn't exist)
        if (dayOfMonth <= daysInTargetMonth) {
          const targetShiftDate = new Date(targetYear, targetMonth - 1, dayOfMonth);

          const newAssignment = queryRunner.manager.getRepository(ScheduleAssignment).create({
            workScheduleId: savedScheduleId,
            userId: assignment.userId,
            shiftTypeId: assignment.shiftTypeId,
            shiftDate: targetShiftDate,
            durationHours: assignment.durationHours,
            notes: assignment.notes,
            workPositionId: assignment.workPositionId || '00000000-0000-0000-0000-000000000001', // Preserve work position or default to Dispecerat
          });

          newAssignments.push(newAssignment);
        }
      }

      if (newAssignments.length > 0) {
        await queryRunner.manager.save(newAssignments);
      }

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }

    return this.findOne(savedScheduleId);
  }

  async delete(id: string, userId?: string): Promise<void> {
    const schedule = await this.findOne(id);
    await this.assertManagerCanEditUsers(
      userId,
      (schedule.assignments || []).map((a) => a.userId),
    );

    if (schedule.status === 'APPROVED' || schedule.status === 'ACTIVE') {
      throw new BadRequestException('Nu se pot sterge programele aprobate sau active');
    }

    // Audit log (before deletion)
    this.auditService
      .log({
        userId,
        action: 'DELETE',
        entity: 'Schedule',
        entityId: id,
        description: `Sters program: ${schedule.name}`,
      })
      .catch((err) => this.logger.warn(`Audit log failed: ${err.message}`));

    await this.assignmentRepository.delete({ workScheduleId: id });
    await this.scheduleRepository.delete(id);
  }

  async getDashboardStats(): Promise<any> {
    // Get current date info
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();

    // Count by status
    const statusCounts = await this.scheduleRepository
      .createQueryBuilder('schedule')
      .select('schedule.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('schedule.status')
      .getRawMany();

    // Count by status for current month
    const currentMonthCounts = await this.scheduleRepository
      .createQueryBuilder('schedule')
      .select('schedule.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .where('schedule.month = :month', { month: currentMonth })
      .andWhere('schedule.year = :year', { year: currentYear })
      .groupBy('schedule.status')
      .getRawMany();

    // Get pending approvals (need admin action)
    const pendingApprovals = await this.scheduleRepository.count({
      where: { status: 'PENDING_APPROVAL' },
    });

    // Get recent schedules
    const recentSchedulesRaw = await this.scheduleRepository.find({
      order: { updatedAt: 'DESC' },
      take: 5,
      relations: ['creator', 'approver'],
    });

    // Remove password from creator and approver
    const recentSchedules = recentSchedulesRaw.map((schedule) => ({
      ...schedule,
      creator: schedule.creator
        ? {
            id: schedule.creator.id,
            email: schedule.creator.email,
            fullName: schedule.creator.fullName,
            role: schedule.creator.role,
          }
        : null,
      approver: schedule.approver
        ? {
            id: schedule.approver.id,
            email: schedule.approver.email,
            fullName: schedule.approver.fullName,
            role: schedule.approver.role,
          }
        : null,
    }));

    // Total employees with schedules this month
    const employeesWithSchedules = await this.assignmentRepository
      .createQueryBuilder('assignment')
      .leftJoin('assignment.schedule', 'schedule')
      .select('COUNT(DISTINCT assignment.userId)', 'count')
      .where('schedule.month = :month', { month: currentMonth })
      .andWhere('schedule.year = :year', { year: currentYear })
      .andWhere('schedule.status IN (:...statuses)', {
        statuses: ['APPROVED', 'ACTIVE'],
      })
      .getRawOne();

    // Format status counts as object
    const statusMap = {
      DRAFT: 0,
      PENDING_APPROVAL: 0,
      APPROVED: 0,
      ACTIVE: 0,
      REJECTED: 0,
      ARCHIVED: 0,
    };

    statusCounts.forEach((item) => {
      statusMap[item.status] = parseInt(item.count);
    });

    const currentMonthMap = {
      DRAFT: 0,
      PENDING_APPROVAL: 0,
      APPROVED: 0,
      ACTIVE: 0,
      REJECTED: 0,
      ARCHIVED: 0,
    };

    currentMonthCounts.forEach((item) => {
      currentMonthMap[item.status] = parseInt(item.count);
    });

    return {
      overall: statusMap,
      currentMonth: currentMonthMap,
      pendingApprovals,
      recentSchedules,
      employeesWithSchedules: parseInt(employeesWithSchedules?.count || '0'),
      currentMonthYear: `${currentYear}-${String(currentMonth).padStart(2, '0')}`,
    };
  }

  async validateLaborLaw(workScheduleId: string): Promise<any> {
    const schedule = await this.findOne(workScheduleId);
    const violations = [];
    const warnings = [];

    // Group assignments by user
    const userAssignments = new Map<string, ScheduleAssignment[]>();
    schedule.assignments.forEach((assignment) => {
      if (!userAssignments.has(assignment.userId)) {
        userAssignments.set(assignment.userId, []);
      }
      userAssignments.get(assignment.userId).push(assignment);
    });

    // Validate each user's schedule
    for (const [userId, assignments] of userAssignments.entries()) {
      const userViolations = this.validateUserSchedule(assignments);
      violations.push(...userViolations.violations);
      warnings.push(...userViolations.warnings);
    }

    const criticalViolations = violations.filter((v) => v.severity === 'CRITICAL');

    return {
      isValid: criticalViolations.length === 0,
      violations,
      warnings,
      criticalViolations,
      validatedAt: new Date(),
    };
  }

  private validateUserSchedule(assignments: ScheduleAssignment[]): {
    violations: any[];
    warnings: any[];
  } {
    const violations = [];
    const warnings = [];

    // Sort assignments by date
    const sortedAssignments = assignments.sort(
      (a, b) => new Date(a.shiftDate).getTime() - new Date(b.shiftDate).getTime(),
    );

    // Determine shift pattern (8h or 12h) from first assignment
    const shiftPattern = sortedAssignments[0]?.durationHours === 12 ? '12H' : '8H';

    if (shiftPattern === '12H') {
      // RULES FOR 12-HOUR SHIFTS
      // 1. After 12h day shift: minimum 24h rest
      // 2. After 12h night shift: minimum 48h rest
      for (let i = 0; i < sortedAssignments.length - 1; i++) {
        const current = sortedAssignments[i];
        const next = sortedAssignments[i + 1];

        const currentDate = new Date(current.shiftDate);
        const nextDate = new Date(next.shiftDate);

        const hoursBetween = this.calculateHoursBetweenShifts(
          currentDate,
          this.parseTime(current.endTime),
          nextDate,
          this.parseTime(next.startTime),
        );

        // Check if current shift is night shift (ends between 06:00-10:00 typically means night shift)
        const isNightShift = current.shiftType?.isNightShift || false;
        const requiredRest = isNightShift ? 48 : 24;

        if (hoursBetween < requiredRest) {
          violations.push({
            type: 'INSUFFICIENT_REST_12H',
            severity: 'CRITICAL',
            message: `Ture 12h: Odihna insuficienta dupa tura ${isNightShift ? 'de noapte' : 'de zi'} (${hoursBetween.toFixed(1)}h < ${requiredRest}h necesar)`,
            legalReference: isNightShift
              ? 'Codul Muncii Art. 111: Angajatii care presteaza munca de noapte au dreptul la cel putin 48 ore de repaus intre ture.'
              : 'Codul Muncii Art. 110: Durata zilnica normala a timpului de munca este de maximum 8 ore. Pentru ture de 12h, este necesar un repaus de minimum 24h.',
            userId: current.userId,
            dates: [current.shiftDate, next.shiftDate],
            shiftType: isNightShift ? 'night' : 'day',
            requiredRest,
            actualRest: hoursBetween,
          });
        }
      }

      // 3. Check weekly hours for 12h shifts (still max 48h)
      const weeklyHours = this.calculateWeeklyHours(sortedAssignments);
      weeklyHours.forEach((hours, weekNumber) => {
        if (hours > 48) {
          violations.push({
            type: 'EXCESSIVE_WEEKLY_HOURS_12H',
            severity: 'CRITICAL',
            message: `Saptamana ${weekNumber}: ${hours}h depaseste maximul de 48h (ture 12h)`,
            legalReference:
              'Codul Muncii Art. 112: Durata maxima legala a timpului de munca nu poate depasi 48 de ore pe saptamana, inclusiv orele suplimentare.',
            userId: sortedAssignments[0].userId,
            weekNumber,
            hours,
          });
        }
      });
    } else {
      // RULES FOR 8-HOUR SHIFTS (3 shifts pattern)
      // 1. Maximum 5 days per week
      // 2. Maximum 40 hours per week
      // 3. Minimum 11h rest between shifts

      const weeklyData = this.calculateWeeklyDataFor8H(sortedAssignments);

      weeklyData.forEach((data, weekNumber) => {
        // Check max 5 days per week
        if (data.days > 5) {
          violations.push({
            type: 'EXCESSIVE_WORK_DAYS',
            severity: 'CRITICAL',
            message: `Saptamana ${weekNumber}: ${data.days} zile de lucru depaseste maximul de 5 zile (ture 8h)`,
            legalReference:
              'Codul Muncii Art. 110 si Art. 113: Saptamana de lucru este de maximum 5 zile lucratoare. Angajatii au dreptul la minimum 2 zile de repaus saptamanal.',
            userId: sortedAssignments[0].userId,
            weekNumber,
            days: data.days,
          });
        }

        // Check max 40h per week
        if (data.hours > 40) {
          violations.push({
            type: 'EXCESSIVE_WEEKLY_HOURS_8H',
            severity: 'CRITICAL',
            message: `Saptamana ${weekNumber}: ${data.hours}h depaseste maximul de 40h (ture 8h)`,
            legalReference:
              'Codul Muncii Art. 110: Durata normala a timpului de munca este de 8 ore pe zi si de 40 de ore pe saptamana.',
            userId: sortedAssignments[0].userId,
            weekNumber,
            hours: data.hours,
          });
        } else if (data.hours === 40) {
          warnings.push({
            type: 'AT_WEEKLY_LIMIT',
            severity: 'WARNING',
            message: `Saptamana ${weekNumber}: ${data.hours}h atinge limita de 40h`,
            userId: sortedAssignments[0].userId,
            weekNumber,
            hours: data.hours,
          });
        }
      });

      // Check 11h rest between shifts for 8h pattern
      for (let i = 0; i < sortedAssignments.length - 1; i++) {
        const current = sortedAssignments[i];
        const next = sortedAssignments[i + 1];

        const hoursBetween = this.calculateHoursBetweenShifts(
          new Date(current.shiftDate),
          this.parseTime(current.endTime),
          new Date(next.shiftDate),
          this.parseTime(next.startTime),
        );

        if (hoursBetween < 11) {
          violations.push({
            type: 'INSUFFICIENT_REST_8H',
            severity: 'CRITICAL',
            message: `Ture 8h: Odihna insuficienta intre ture (${hoursBetween.toFixed(1)}h < 11h necesar)`,
            legalReference:
              'Codul Muncii Art. 113: Durata minima a repausului zilnic este de 12 ore consecutive. In cazul programului de lucru in ture, repausul intre ture trebuie sa fie de minimum 11 ore.',
            userId: current.userId,
            dates: [current.shiftDate, next.shiftDate],
            actualRest: hoursBetween,
          });
        }
      }
    }

    // 4. Check weekly rest (min 35 consecutive hours) - applies to both patterns
    const weeklyRestViolations = this.checkWeeklyRest(sortedAssignments);
    violations.push(...weeklyRestViolations);

    return { violations, warnings };
  }

  private parseTime(timeString: string): { hours: number; minutes: number } {
    const [hours, minutes] = timeString.split(':').map(Number);
    return { hours, minutes };
  }

  private calculateHoursBetweenShifts(
    date1: Date,
    endTime: { hours: number; minutes: number },
    date2: Date,
    startTime: { hours: number; minutes: number },
  ): number {
    const end = new Date(date1);
    end.setHours(endTime.hours, endTime.minutes, 0, 0);

    const start = new Date(date2);
    start.setHours(startTime.hours, startTime.minutes, 0, 0);

    const diff = start.getTime() - end.getTime();
    return diff / (1000 * 60 * 60); // Convert to hours
  }

  private calculateWeeklyHours(assignments: ScheduleAssignment[]): Map<number, number> {
    const weeklyHours = new Map<number, number>();

    assignments.forEach((assignment) => {
      const date = new Date(assignment.shiftDate);
      const weekNumber = this.getWeekNumber(date);

      const currentHours = weeklyHours.get(weekNumber) || 0;
      weeklyHours.set(weekNumber, currentHours + assignment.durationHours);
    });

    return weeklyHours;
  }

  private calculateWeeklyDataFor8H(
    assignments: ScheduleAssignment[],
  ): Map<number, { hours: number; days: number }> {
    const weeklyData = new Map<number, { hours: number; days: number }>();

    assignments.forEach((assignment) => {
      const date = new Date(assignment.shiftDate);
      const weekNumber = this.getWeekNumber(date);

      const current = weeklyData.get(weekNumber) || { hours: 0, days: 0 };
      weeklyData.set(weekNumber, {
        hours: current.hours + assignment.durationHours,
        days: current.days + 1,
      });
    });

    return weeklyData;
  }

  private getWeekNumber(date: Date): number {
    const firstDayOfYear = new Date(date.getFullYear(), 0, 1);
    const pastDaysOfYear = (date.getTime() - firstDayOfYear.getTime()) / 86400000;
    return Math.ceil((pastDaysOfYear + firstDayOfYear.getDay() + 1) / 7);
  }

  private checkWeeklyRest(assignments: ScheduleAssignment[]): any[] {
    const violations = [];

    // Group by week
    const weekGroups = new Map<number, ScheduleAssignment[]>();
    assignments.forEach((assignment) => {
      const weekNumber = this.getWeekNumber(new Date(assignment.shiftDate));
      if (!weekGroups.has(weekNumber)) {
        weekGroups.set(weekNumber, []);
      }
      weekGroups.get(weekNumber).push(assignment);
    });

    // Check each week for 35h consecutive rest
    weekGroups.forEach((weekAssignments, weekNumber) => {
      const sorted = weekAssignments.sort(
        (a, b) => new Date(a.shiftDate).getTime() - new Date(b.shiftDate).getTime(),
      );

      let maxRestPeriod = 0;

      for (let i = 0; i < sorted.length - 1; i++) {
        const current = sorted[i];
        const next = sorted[i + 1];

        const restHours = this.calculateHoursBetweenShifts(
          new Date(current.shiftDate),
          this.parseTime(current.endTime),
          new Date(next.shiftDate),
          this.parseTime(next.startTime),
        );

        maxRestPeriod = Math.max(maxRestPeriod, restHours);
      }

      if (maxRestPeriod < 35) {
        violations.push({
          type: 'INSUFFICIENT_WEEKLY_REST',
          severity: 'CRITICAL',
          message: `Week ${weekNumber}: No 35h consecutive rest period found (max ${maxRestPeriod.toFixed(1)}h)`,
          userId: sorted[0].userId,
          weekNumber,
        });
      }
    });

    return violations;
  }

  async getShiftTypes(): Promise<ShiftType[]> {
    return this.shiftTypeRepository.find({
      order: { displayOrder: 'ASC' },
    });
  }

  /**
   * Get today's dispatcher assignments (employees working in Dispecerat position)
   */
  async getTodayDispatcherAssignments(): Promise<any[]> {
    // Use Romania timezone (Europe/Bucharest) to get correct "today" date
    const now = new Date();
    const romaniaTime = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Bucharest' }));
    const todayStr = romaniaTime.toISOString().split('T')[0]; // YYYY-MM-DD format in Romania timezone

    this.logger.log(`Fetching dispatchers for today: ${todayStr} (Romania time)`);

    // Query assignments for today with Dispecerat or Control work position
    const assignments = await this.assignmentRepository
      .createQueryBuilder('assignment')
      .leftJoinAndSelect('assignment.user', 'user')
      .leftJoinAndSelect('user.department', 'department')
      .leftJoinAndSelect('assignment.shiftType', 'shiftType')
      .leftJoinAndSelect('assignment.workPosition', 'workPosition')
      .leftJoinAndSelect('assignment.schedule', 'schedule')
      .where('DATE(assignment.shiftDate) = :today', { today: todayStr })
      .andWhere('schedule.status = :status', { status: 'APPROVED' })
      .andWhere('workPosition.shortName IN (:...positions)', { positions: ['DISP', 'CTRL'] })
      .orderBy('workPosition.shortName', 'ASC')
      .addOrderBy('shiftType.startTime', 'ASC')
      .getMany();

    // Format the response
    // Extract shift code from name (e.g., "Zi (07-19)" -> "Z", "Noapte (19-07)" -> "N")
    return assignments.map((assignment) => {
      const shiftName = assignment.shiftType?.name || '';
      let shiftCode = '';
      if (shiftName.toLowerCase().includes('zi')) {
        shiftCode = 'Z';
      } else if (shiftName.toLowerCase().includes('noapte')) {
        shiftCode = 'N';
      } else if (shiftName.toLowerCase().includes('liber')) {
        shiftCode = 'L';
      }

      return {
        id: assignment.id,
        userId: assignment.userId,
        userName: assignment.user?.fullName || 'Unknown',
        userEmail: assignment.user?.email,
        departmentName: assignment.user?.department?.name || '',
        shiftType: assignment.shiftType?.name || 'Unknown',
        shiftCode,
        startTime: assignment.shiftType?.startTime,
        endTime: assignment.shiftType?.endTime,
        workPosition: assignment.workPosition?.name || 'Dispecerat',
        workPositionCode: assignment.workPosition?.shortName || 'DISP',
      };
    });
  }

  /**
   * Get colleagues working at the same position (DISP or CTRL) for today and tomorrow.
   * Only returns results for users in Dispecerat or Control departments.
   */
  async getColleaguesByPosition(
    userId: string,
    role?: string,
  ): Promise<{ today: any[]; tomorrow: any[]; next?: any[]; userPosition: string | null }> {
    const now = new Date();
    const romaniaTime = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Bucharest' }));
    const todayStr = romaniaTime.toISOString().split('T')[0];

    // Tomorrow in Romania timezone
    const tomorrowDate = new Date(romaniaTime);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowStr = tomorrowDate.toISOString().split('T')[0];

    // First, find if this user has an assignment today with a work position
    const userTodayAssignment = await this.assignmentRepository
      .createQueryBuilder('assignment')
      .leftJoinAndSelect('assignment.workPosition', 'workPosition')
      .leftJoinAndSelect('assignment.schedule', 'schedule')
      .leftJoinAndSelect('assignment.user', 'user')
      .leftJoinAndSelect('user.department', 'department')
      .where('assignment.userId = :userId', { userId })
      .andWhere('DATE(assignment.shiftDate) = :today', { today: todayStr })
      .andWhere('schedule.status = :status', { status: 'APPROVED' })
      .getOne();

    // Determine user's position: from today's assignment or from their department
    let positionCode: string | null = null;

    if (userTodayAssignment?.workPosition?.shortName) {
      positionCode = userTodayAssignment.workPosition.shortName;
    } else {
      // Fallback: check department name
      const deptName = userTodayAssignment?.user?.department?.name || '';
      if (deptName === 'Dispecerat') positionCode = 'DISP';
      else if (deptName === 'Control') positionCode = 'CTRL';
    }

    // If no position found, try to find from user's department directly
    if (!positionCode) {
      const userEntity = await this.assignmentRepository.manager
        .getRepository('User')
        .createQueryBuilder('user')
        .leftJoinAndSelect('user.department', 'department')
        .where('user.id = :userId', { userId })
        .getOne();

      const deptName = (userEntity as any)?.department?.name || '';
      if (deptName === 'Dispecerat') positionCode = 'DISP';
      else if (deptName === 'Control') positionCode = 'CTRL';
    }

    if (!positionCode) {
      return { today: [], tomorrow: [], userPosition: null };
    }

    // Helper to fetch colleagues for a given date
    const fetchColleagues = async (dateStr: string) => {
      const assignments = await this.assignmentRepository
        .createQueryBuilder('assignment')
        .leftJoinAndSelect('assignment.user', 'user')
        .leftJoinAndSelect('user.department', 'department')
        .leftJoinAndSelect('assignment.shiftType', 'shiftType')
        .leftJoinAndSelect('assignment.workPosition', 'workPosition')
        .leftJoinAndSelect('assignment.schedule', 'schedule')
        .where('DATE(assignment.shiftDate) = :date', { date: dateStr })
        // Aceleasi programe pe care omul le vede si in "Programul meu" (fara respinse/arhivate)
        .andWhere('schedule.status NOT IN (:...hidden)', { hidden: ['REJECTED', 'ARCHIVED'] })
        // Pozitia de lucru (DISP/CTRL); turele fara pozitie se iau dupa departamentul omului
        .andWhere(
          new Brackets((qb) =>
            qb
              .where('workPosition.shortName = :position', { position: positionCode })
              .orWhere('(assignment.workPositionId IS NULL AND department.name = :deptName)', {
                deptName: positionCode === 'DISP' ? 'Dispecerat' : 'Control',
              }),
          ),
        )
        .orderBy('shiftType.startTime', 'ASC')
        .getMany();

      const working = assignments.filter((a) => {
        const name = (a.shiftType?.name || '').toLowerCase();
        const notes = (a.notes || '').toLowerCase();
        return a.shiftTypeId && !name.includes('liber') && !notes.startsWith('concediu');
      });
      return working.map((assignment) => {
        const shiftName = assignment.shiftType?.name || '';
        let shiftCode = '';
        if (shiftName.toLowerCase().includes('zi')) shiftCode = 'Z';
        else if (shiftName.toLowerCase().includes('noapte')) shiftCode = 'N';
        else if (shiftName.toLowerCase().includes('liber')) shiftCode = 'L';

        return {
          id: assignment.id,
          userId: assignment.userId,
          userName: assignment.user?.fullName || 'Unknown',
          shiftType: assignment.shiftType?.name || 'Unknown',
          shiftCode,
          startTime: assignment.shiftType?.startTime,
          endTime: assignment.shiftType?.endTime,
          workPosition: assignment.workPosition?.name || '',
          workPositionCode: assignment.workPosition?.shortName || '',
          isCurrentUser: assignment.userId === userId,
        };
      });
    };

    const [today, tomorrow] = await Promise.all([
      fetchColleagues(todayStr),
      fetchColleagues(tomorrowStr),
    ]);

    // Userii simpli (Dispecerat / Control) vad doar:
    // - AZI, daca lucreaza azi: colegii din aceeasi tura (+ la Dispecerat cine intra in
    //   tura urmatoare)
    // - MAINE, daca lucreaza maine: colegii din aceeasi tura de maine
    // Nimic despre alte zile.
    if (role === 'USER') {
      const sameShiftAs = (list: any[]) => {
        const mine = list.find((c) => c.isCurrentUser);
        if (!mine) return [];
        return list.filter((c) => c.startTime === mine.startTime && c.endTime === mine.endTime);
      };
      const todayShift = sameShiftAs(today);
      const tomorrowShift = sameShiftAs(tomorrow);
      let next: any[] = [];
      const mine = todayShift.find((c) => c.isCurrentUser);
      if (mine && positionCode === 'DISP') {
        const later = today.filter((c) => (c.startTime || '') > (mine.startTime || ''));
        const pool = later.length ? later : tomorrow; // dupa tura de noapte urmeaza tura de dimineata
        const firstStart = pool.map((c) => c.startTime || '').sort()[0];
        next = pool.filter((c) => (c.startTime || '') === firstStart && !c.isCurrentUser);
      }
      return { today: todayShift, tomorrow: tomorrowShift, next, userPosition: positionCode };
    }

    return { today, tomorrow, userPosition: positionCode };
  }

  /**
   * Pentru un user care lucreaza la Dispecerat, returneaza pentru fiecare zi
   * din luna in care are tura la DISP, colegii care lucreaza in aceeasi zi
   * la aceeasi pozitie (DISP). Doar programe APROBATE.
   * Folosit in "Programul Meu" ca userul sa vada cu cine e pe tura.
   */
  async getMonthlyColleaguesByPosition(
    userId: string,
    monthYear: string,
  ): Promise<{ userPosition: string | null; days: Array<{ date: string; colleagues: any[] }> }> {
    const [year, month] = (monthYear || '').split('-').map(Number);
    if (!year || !month) {
      return { userPosition: null, days: [] };
    }

    const pad = (n: number) => String(n).padStart(2, '0');
    const monthStart = `${year}-${pad(month)}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const monthEnd = `${year}-${pad(month)}-${pad(lastDay)}`;

    const toDateStr = (d: any): string =>
      typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10);

    // Zilele in care userul lucreaza la DISP in luna (din programe aprobate)
    const userAssignments = await this.assignmentRepository
      .createQueryBuilder('assignment')
      .leftJoin('assignment.workPosition', 'workPosition')
      .leftJoin('assignment.schedule', 'schedule')
      .where('assignment.userId = :userId', { userId })
      .andWhere('assignment.shiftDate BETWEEN :start AND :end', {
        start: monthStart,
        end: monthEnd,
      })
      .andWhere('schedule.status = :status', { status: 'APPROVED' })
      .andWhere('workPosition.shortName = :position', { position: 'DISP' })
      .getMany();

    if (userAssignments.length === 0) {
      return { userPosition: null, days: [] };
    }

    const userDates = [...new Set(userAssignments.map((a) => toDateStr(a.shiftDate)))];

    // Toate assignment-urile DISP din acele zile (toti userii), programe aprobate
    const allAssignments = await this.assignmentRepository
      .createQueryBuilder('assignment')
      .leftJoinAndSelect('assignment.user', 'user')
      .leftJoinAndSelect('assignment.shiftType', 'shiftType')
      .leftJoinAndSelect('assignment.workPosition', 'workPosition')
      .leftJoin('assignment.schedule', 'schedule')
      .where('assignment.shiftDate IN (:...dates)', { dates: userDates })
      .andWhere('schedule.status = :status', { status: 'APPROVED' })
      .andWhere('workPosition.shortName = :position', { position: 'DISP' })
      .orderBy('shiftType.startTime', 'ASC')
      .addOrderBy('user.fullName', 'ASC')
      .getMany();

    const byDate = new Map<string, any[]>();
    for (const a of allAssignments) {
      const dateStr = toDateStr(a.shiftDate);
      const shiftName = a.shiftType?.name || '';
      let shiftCode = '';
      if (shiftName.toLowerCase().includes('zi')) shiftCode = 'Z';
      else if (shiftName.toLowerCase().includes('noapte')) shiftCode = 'N';

      if (!byDate.has(dateStr)) byDate.set(dateStr, []);
      byDate.get(dateStr)!.push({
        userId: a.userId,
        userName: a.user?.fullName || 'Necunoscut',
        shiftType: shiftName,
        shiftCode,
        startTime: a.shiftType?.startTime,
        endTime: a.shiftType?.endTime,
        isCurrentUser: a.userId === userId,
      });
    }

    const days = userDates.sort().map((date) => ({ date, colleagues: byDate.get(date) || [] }));

    return { userPosition: 'DISP', days };
  }

  /**
   * Send email notifications to all employees affected by a schedule
   */
  async sendScheduleNotifications(
    scheduleId: string,
    notificationType: 'created' | 'updated' | 'approved' | 'rejected',
    rejectionReason?: string,
    onlyUserIds?: string[],
  ): Promise<{ success: number; failed: number }> {
    try {
      const schedule = await this.findOne(scheduleId);

      // Get unique user IDs from assignments. When onlyUserIds is provided (ex: la un
      // update care a atins doar un subset de angajati), trimitem email DOAR acelora,
      // ca sa nu primeasca colegii nemodificati un email de "program actualizat".
      const allUserIds = [...new Set(schedule.assignments.map((a) => a.userId))];
      const userIds =
        onlyUserIds && onlyUserIds.length > 0
          ? allUserIds.filter((uid) => onlyUserIds.includes(uid))
          : allUserIds;

      if (userIds.length === 0) {
        this.logger.log('No employees to notify for schedule ' + scheduleId);
        return { success: 0, failed: 0 };
      }

      // Get user details (email, name)
      const users = await this.userRepository.find({
        where: { id: In(userIds) },
      });
      const userMap = new Map(users.map((u) => [u.id, u]));

      const monthYear = `${schedule.year}-${String(schedule.month).padStart(2, '0')}`;

      // Prepare email data for each user
      const emailDataList: ScheduleEmailData[] = [];

      for (const userId of userIds) {
        const user = userMap.get(userId);
        if (!user || !user.email) {
          this.logger.warn(`User ${userId} not found or has no email`);
          continue;
        }

        // Get this user's shifts
        const userAssignments = schedule.assignments.filter((a) => a.userId === userId);
        const shifts = userAssignments.map((a) => ({
          date: new Date(a.shiftDate).toLocaleDateString('ro-RO', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }),
          shiftType: a.shiftType?.name || 'Tura',
          startTime: a.shiftType?.startTime || '',
          endTime: a.shiftType?.endTime || '',
          workPosition: a.workPosition?.name || 'Dispecerat',
        }));

        emailDataList.push({
          employeeEmail: user.email,
          employeeName: user.fullName || user.email,
          monthYear,
          scheduleType: notificationType,
          shifts,
          rejectionReason,
        });
      }

      // Send emails
      const result = await this.emailService.sendBulkScheduleNotifications(emailDataList);

      this.logger.log(
        `Schedule notifications sent for ${scheduleId}: ${result.success} success, ${result.failed} failed`,
      );

      return result;
    } catch (error) {
      this.logger.error(`Failed to send schedule notifications: ${error.message}`);
      return { success: 0, failed: 0 };
    }
  }
}
