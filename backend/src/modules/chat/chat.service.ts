import { managerDeptScope } from '../../common/utils/manager-scope';
import { chatAudienceNames } from './chat-routing';
import { RealtimeService } from '../../common/realtime/realtime.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThan, Repository } from 'typeorm';
import {
  CHAT_REACTIONS,
  ChatConversation,
  ChatMessage,
  ChatReaction,
  ChatRead,
} from './entities/chat.entities';
import { User, UserRole } from '../users/entities/user.entity';
import { Department } from '../departments/entities/department.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { Notification, NotificationType } from '../notifications/entities/notification.entity';

type Requester = { id: string; role: string };

const ADMIN_ROLES: string[] = [UserRole.ADMIN, UserRole.MASTER_ADMIN];
const ANNOUNCERS: string[] = [UserRole.MANAGER, UserRole.ADMIN, UserRole.MASTER_ADMIN];
const PAGE_SIZE = 100;

/** Mesajele care apar in grupul unui departament (alias-ul mesajului: m, al grupului: c). */
const DEPT_FEED_SQL = `(m.audience_dept_ids @> jsonb_build_array(c.department_id::text)
  OR (m.audience_dept_ids IS NULL AND m.conversation_id = c.id))`;

export interface ComposeInfo {
  multi: boolean;
  options: Array<{ id: string; name: string }>;
  defaultTargetIds: string[];
}

export interface ConversationSummary {
  id: string;
  type: ChatConversation['type'];
  title: string;
  subtitle?: string;
  otherUserId?: string;
  canWrite: boolean;
  lastMessage?: { text: string; userName: string; userId: string; createdAt: Date };
  lastMessageAt: Date | null;
  unreadCount: number;
}

/**
 * Chat-ul aplicatiei:
 *  - mesaje private intre oricare doi oameni;
 *  - un grup automat pe fiecare departament (membrii departamentului + managerul lui;
 *    adminii pot intra in toate);
 *  - canalul de anunturi: il citeste toata lumea, scriu doar managerii si adminii.
 * Notificari: in-app + push, fara email, cel mult una necitita pe conversatie si om.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @InjectRepository(ChatConversation)
    private readonly convRepo: Repository<ChatConversation>,
    @InjectRepository(ChatMessage)
    private readonly msgRepo: Repository<ChatMessage>,
    @InjectRepository(ChatRead)
    private readonly readRepo: Repository<ChatRead>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(Department)
    private readonly deptRepo: Repository<Department>,
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional()
    @InjectRepository(ChatReaction)
    private readonly reactionRepo?: Repository<ChatReaction>,
  ) {}

  // ============== HELPERS ==============

  private isAdmin(u: { role: string }) {
    return ADMIN_ROLES.includes(u.role);
  }

  private async loadMe(requester: Requester): Promise<User> {
    const me = await this.userRepo.findOne({
      where: { id: requester.id },
      relations: ['department'],
    });
    if (!me || !me.isActive) throw new ForbiddenException();
    return me;
  }

  private directKey(a: string, b: string) {
    return [a, b].sort().join(':');
  }

  private async ensureAnnouncements(): Promise<ChatConversation> {
    let conv = await this.convRepo.findOne({ where: { type: 'ANNOUNCEMENTS' } });
    if (!conv) {
      await this.convRepo
        .createQueryBuilder()
        .insert()
        .into(ChatConversation)
        .values({ type: 'ANNOUNCEMENTS' })
        .orIgnore()
        .execute();
      conv = await this.convRepo.findOne({ where: { type: 'ANNOUNCEMENTS' } });
    }
    return conv!;
  }

  private async ensureDepartmentConversations(deptIds: string[]): Promise<ChatConversation[]> {
    if (deptIds.length === 0) return [];
    const existing = await this.convRepo.find({ where: { departmentId: In(deptIds) } });
    const missing = deptIds.filter((id) => !existing.some((c) => c.departmentId === id));
    for (const departmentId of missing) {
      await this.convRepo
        .createQueryBuilder()
        .insert()
        .into(ChatConversation)
        .values({ type: 'DEPARTMENT', departmentId })
        .orIgnore()
        .execute();
    }
    return missing.length ? this.convRepo.find({ where: { departmentId: In(deptIds) } }) : existing;
  }

  /** Departamentele ale caror grupuri le vede omul. */
  private async visibleDepartmentIds(me: User): Promise<string[]> {
    // Managerul pe "toate departamentele" vede toate grupurile, ca adminul
    const allDepts = this.isAdmin(me) || (me.role === UserRole.MANAGER && !managerDeptScope(me));
    if (allDepts) {
      const rows = await this.deptRepo
        .createQueryBuilder('d')
        .innerJoin(User, 'u', 'u.departmentId = d.id AND u.isActive = true')
        .select('d.id', 'id')
        .groupBy('d.id')
        .getRawMany();
      return rows.map((r) => r.id);
    }
    const ids = new Set<string>();
    if (me.departmentId) ids.add(me.departmentId);
    const managed = await this.deptRepo.find({ where: { managerId: me.id }, select: ['id'] });
    managed.forEach((d) => ids.add(d.id));
    (managerDeptScope(me) || []).forEach((d) => ids.add(d));
    return [...ids];
  }

  /** Verifica accesul la o conversatie si daca omul poate scrie in ea. */
  private async access(
    conv: ChatConversation,
    me: User,
  ): Promise<{ canRead: boolean; canWrite: boolean }> {
    if (conv.type === 'ANNOUNCEMENTS') {
      return { canRead: true, canWrite: ANNOUNCERS.includes(me.role) };
    }
    if (conv.type === 'DIRECT') {
      const ok = !!conv.directKey?.split(':').includes(me.id);
      return { canRead: ok, canWrite: ok };
    }
    if (this.isAdmin(me)) return { canRead: true, canWrite: true };
    const visible = await this.visibleDepartmentIds(me);
    const ok = !!conv.departmentId && visible.includes(conv.departmentId);
    return { canRead: ok, canWrite: ok };
  }

  private async getConversationOrFail(id: string): Promise<ChatConversation> {
    const conv = await this.convRepo.findOne({ where: { id } });
    if (!conv) throw new NotFoundException('Conversatia nu a fost gasita');
    return conv;
  }

  /** Cine primeste notificare / e membru (fara autor). */
  private async recipientsOf(conv: ChatConversation, authorId: string): Promise<string[]> {
    let ids: string[] = [];
    if (conv.type === 'DIRECT') {
      ids = conv.directKey!.split(':');
    } else if (conv.type === 'DEPARTMENT') {
      const dept = await this.deptRepo.findOne({ where: { id: conv.departmentId! } });
      const users = await this.userRepo.find({
        where: { departmentId: conv.departmentId!, isActive: true },
        select: ['id'],
      });
      ids = users.map((u) => u.id);
      if (dept?.managerId) ids.push(dept.managerId);
      // + managerii care au departamentul alocat explicit
      const managers = await this.userRepo.find({
        where: { role: UserRole.MANAGER, isActive: true },
      });
      for (const m of managers) {
        if ((managerDeptScope(m) || []).includes(conv.departmentId!)) ids.push(m.id);
      }
    } else {
      const users = await this.userRepo.find({ where: { isActive: true }, select: ['id'] });
      ids = users.map((u) => u.id);
    }
    return [...new Set(ids)].filter((id) => id !== authorId);
  }

  // ============== LISTA CONVERSATII ==============

  async listConversations(requester: Requester): Promise<ConversationSummary[]> {
    const me = await this.loadMe(requester);
    const announcements = await this.ensureAnnouncements();
    const deptConvs = await this.ensureDepartmentConversations(await this.visibleDepartmentIds(me));
    const directs = await this.convRepo
      .createQueryBuilder('c')
      .where("c.type = 'DIRECT'")
      .andWhere('(c.directKey LIKE :a OR c.directKey LIKE :b)', {
        a: `${me.id}:%`,
        b: `%:${me.id}`,
      })
      .andWhere('c.lastMessageAt IS NOT NULL')
      .getMany();

    const convs = [announcements, ...deptConvs, ...directs];
    const ids = convs.map((c) => c.id);

    // Ultimul mesaj si necititele. Grupurile de departament arata toate mesajele
    // care le privesc (si cele trimise din alte departamente catre ele).
    const deptIds = deptConvs.map((c) => c.id);
    const otherConvIds = ids.filter((id) => !deptIds.includes(id));
    type LastRow = {
      conversation_id: string;
      message: string;
      user_id: string;
      created_at: Date;
      full_name: string;
    };
    const lastRows: LastRow[] = [
      ...(await this.msgRepo.query(
        `SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.message, m.user_id, m.created_at, u.full_name
           FROM chat_messages m JOIN users u ON u.id = m.user_id
           WHERE m.conversation_id = ANY($1)
           ORDER BY m.conversation_id, m.created_at DESC`,
        [otherConvIds],
      )),
      ...(deptIds.length
        ? await this.msgRepo.query(
            `SELECT c.id AS conversation_id, lm.message, lm.user_id, lm.created_at, lm.full_name
               FROM chat_conversations c
               CROSS JOIN LATERAL (
                 SELECT m.message, m.user_id, m.created_at, u.full_name
                   FROM chat_messages m JOIN users u ON u.id = m.user_id
                  WHERE ${DEPT_FEED_SQL}
                  ORDER BY m.created_at DESC LIMIT 1) lm
              WHERE c.id = ANY($1)`,
            [deptIds],
          )
        : []),
    ];
    const lastMap = new Map(lastRows.map((r) => [r.conversation_id, r]));

    // Necitite: mesajele altora de dupa ultima citire
    const unreadRows: Array<{ conversation_id: string; c: string }> = [
      ...(await this.msgRepo.query(
        `SELECT m.conversation_id, COUNT(*)::int AS c
         FROM chat_messages m
         LEFT JOIN chat_reads r ON r.conversation_id = m.conversation_id AND r.user_id = $2
         WHERE m.conversation_id = ANY($1) AND m.user_id <> $2
           AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
         GROUP BY m.conversation_id`,
        [otherConvIds, me.id],
      )),
      ...(deptIds.length
        ? await this.msgRepo.query(
            `SELECT c.id AS conversation_id,
                    (SELECT COUNT(*)::int FROM chat_messages m
                      WHERE ${DEPT_FEED_SQL} AND m.user_id <> $2
                        AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)) AS c
               FROM chat_conversations c
               LEFT JOIN chat_reads r ON r.conversation_id = c.id AND r.user_id = $2
              WHERE c.id = ANY($1)`,
            [deptIds, me.id],
          )
        : []),
    ];
    const unreadMap = new Map(unreadRows.map((r) => [r.conversation_id, Number(r.c)]));

    // Nume pentru titluri
    const otherIds = directs.map((c) => c.directKey!.split(':').find((id) => id !== me.id)!);
    const others = otherIds.length
      ? await this.userRepo.find({ where: { id: In(otherIds) }, relations: ['department'] })
      : [];
    const otherMap = new Map(others.map((u) => [u.id, u]));
    const depts = deptConvs.length
      ? await this.deptRepo.find({ where: { id: In(deptConvs.map((c) => c.departmentId!)) } })
      : [];
    const deptName = new Map(depts.map((d) => [d.id, d.name]));

    const summaries: ConversationSummary[] = convs.map((c) => {
      const last = lastMap.get(c.id);
      let title = 'Anunturi';
      let subtitle: string | undefined = 'Pentru toata lumea';
      let otherUserId: string | undefined;
      let canWrite = ANNOUNCERS.includes(me.role);
      if (c.type === 'DEPARTMENT') {
        title = deptName.get(c.departmentId!) || 'Departament';
        subtitle = 'Grupul departamentului';
        canWrite = true;
      } else if (c.type === 'DIRECT') {
        otherUserId = c.directKey!.split(':').find((id) => id !== me.id);
        const other = otherMap.get(otherUserId!);
        title = other?.fullName || 'Utilizator';
        subtitle = other?.department?.name || undefined;
        canWrite = true;
      }
      return {
        id: c.id,
        type: c.type,
        title,
        subtitle,
        otherUserId,
        canWrite,
        lastMessage: last
          ? {
              text: last.message,
              userName: last.full_name,
              userId: last.user_id,
              createdAt: last.created_at,
            }
          : undefined,
        lastMessageAt: last?.created_at ?? c.lastMessageAt,
        unreadCount: unreadMap.get(c.id) || 0,
      };
    });

    // Anunturile primele, apoi dupa ultimul mesaj
    const order = { ANNOUNCEMENTS: 0, DEPARTMENT: 1, DIRECT: 1 } as const;
    return summaries.sort(
      (a, b) =>
        order[a.type] - order[b.type] ||
        new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime() ||
        a.title.localeCompare(b.title),
    );
  }

  async unreadTotal(requester: Requester) {
    const list = await this.listConversations(requester);
    return { count: list.reduce((s, c) => s + c.unreadCount, 0) };
  }

  // ============== MESAJE ==============

  async getMessages(conversationId: string, requester: Requester, before?: string) {
    const me = await this.loadMe(requester);
    const conv = await this.getConversationOrFail(conversationId);
    const { canRead, canWrite } = await this.access(conv, me);
    if (!canRead) throw new ForbiddenException('Nu ai acces la aceasta conversatie');

    let rows: ChatMessage[];
    if (conv.type === 'DEPARTMENT') {
      const qb = this.msgRepo
        .createQueryBuilder('m')
        .leftJoinAndSelect('m.user', 'user')
        .leftJoinAndSelect('user.department', 'userDept')
        .innerJoin(ChatConversation, 'c', 'c.id = :cid', { cid: conv.id })
        .where(DEPT_FEED_SQL)
        .orderBy('m.createdAt', 'DESC')
        .take(PAGE_SIZE);
      if (before) qb.andWhere('m.createdAt < :before', { before: new Date(before) });
      rows = await qb.getMany();
    } else {
      rows = await this.msgRepo.find({
        where: { conversationId, ...(before ? { createdAt: LessThan(new Date(before)) } : {}) },
        relations: ['user'],
        order: { createdAt: 'DESC' },
        take: PAGE_SIZE,
      });
    }
    if (!before) {
      // Conversatie privata: anuntam celalalt om ca i-am vazut mesajele (doar cand chiar
      // erau mesaje noi de la el, ca sa nu se creeze o bucla de reimprospatari).
      let seenNew = false;
      if (conv.type === 'DIRECT') {
        const newestOther = rows.find((m) => m.userId !== me.id);
        if (newestOther) {
          const prev = await this.readRepo.findOne({ where: { conversationId, userId: me.id } });
          seenNew = !prev || prev.lastReadAt < newestOther.createdAt;
          if (seenNew) {
            await this.markRead(conversationId, me.id);
            this.realtime?.emit([newestOther.userId], 'chat', { conversationId });
          }
        }
      }
      if (!seenNew) await this.markRead(conversationId, me.id);
    }

    // Etichete "De la -> Catre" pentru mesajele din grupuri
    const deptName = new Map<string, string>();
    if (conv.type === 'DEPARTMENT') {
      (await this.deptRepo.find({ select: ['id', 'name'] })).forEach((d) =>
        deptName.set(d.id, d.name),
      );
    }
    const names = (ids: string[] | null) =>
      (ids || []).map((id) => deptName.get(id)).filter((n): n is string => !!n);

    // Mesajele citate (raspunsuri)
    const replyIds = [...new Set(rows.map((m) => m.replyToId).filter((x): x is string => !!x))];
    const replyMap = new Map<string, { id: string; userName: string; text: string }>();
    if (replyIds.length) {
      const quoted = await this.msgRepo.find({ where: { id: In(replyIds) }, relations: ['user'] });
      quoted.forEach((q) =>
        replyMap.set(q.id, {
          id: q.id,
          userName: q.user?.fullName || 'Utilizator',
          text: q.message.length > 160 ? `${q.message.slice(0, 160)}…` : q.message,
        }),
      );
    }

    // Conversatii private: pana unde a citit celalalt (pentru "Vazut")
    let otherReadAt: Date | null = null;
    if (conv.type === 'DIRECT') {
      const otherId = conv.directKey?.split(':').find((id) => id !== me.id);
      if (otherId) {
        const r = await this.readRepo.findOne({ where: { conversationId, userId: otherId } });
        otherReadAt = r?.lastReadAt ?? null;
      }
    }

    // Reactiile (emoji) grupate pe mesaj
    const reactionMap = new Map<
      string,
      Array<{ emoji: string; count: number; mine: boolean; names: string[] }>
    >();
    if (this.reactionRepo && rows.length) {
      const reactions = await this.reactionRepo
        .createQueryBuilder('r')
        .leftJoin(User, 'u', 'u.id = r.userId')
        .select([
          'r.messageId AS "messageId"',
          'r.emoji AS emoji',
          'r.userId AS "userId"',
          'u.fullName AS "name"',
        ])
        .where('r.messageId IN (:...ids)', { ids: rows.map((m) => m.id) })
        .orderBy('r.createdAt', 'ASC')
        .getRawMany<{ messageId: string; emoji: string; userId: string; name: string | null }>();
      for (const r of reactions) {
        const list = reactionMap.get(r.messageId) || [];
        let item = list.find((x) => x.emoji === r.emoji);
        if (!item) {
          item = { emoji: r.emoji, count: 0, mine: false, names: [] };
          list.push(item);
        }
        item.count++;
        if (r.userId === me.id) item.mine = true;
        if (r.name) item.names.push(r.name);
        reactionMap.set(r.messageId, list);
      }
    }

    // "Vazut de X/Y" la mesajele proprii din grupuri (managerii si adminii il vad la toate)
    const management = this.isAdmin(me) || me.role === UserRole.MANAGER;
    const seenTargets = rows.filter((m) => m.userId === me.id || management);
    const seenMap = await this.seenInfo(conv, seenTargets).catch((err) => {
      this.logger.warn(`Vazut de: ${err?.message}`);
      return new Map();
    });

    return {
      otherReadAt,
      canWrite,
      hasMore: rows.length === PAGE_SIZE,
      compose: conv.type === 'DEPARTMENT' && canWrite ? await this.composeInfo(me, conv) : null,
      messages: rows.reverse().map((m) => {
        const routed = conv.type === 'DEPARTMENT' && !!m.targetDeptIds?.length;
        const to = routed ? names(m.targetDeptIds) : [];
        const fromName = m.user?.department?.name || null;
        return {
          id: m.id,
          userId: m.userId,
          userName: m.user?.fullName || 'Utilizator',
          userRole: m.user?.role,
          message: m.message,
          createdAt: m.createdAt,
          ...(reactionMap.has(m.id) ? { reactions: reactionMap.get(m.id) } : {}),
          ...(seenMap.has(m.id)
            ? {
                seenCount: seenMap.get(m.id)!.seen.length,
                audienceCount: seenMap.get(m.id)!.seen.length + seenMap.get(m.id)!.notSeen.length,
              }
            : {}),
          ...(m.replyToId
            ? {
                replyTo: replyMap.get(m.replyToId) || {
                  id: m.replyToId,
                  userName: '',
                  text: '',
                  deleted: true,
                },
              }
            : {}),
          ...(routed
            ? {
                fromDepartment: fromName,
                toDepartments: to,
                alsoVisibleTo: names(m.audienceDeptIds).filter(
                  (n) => !to.includes(n) && n !== fromName,
                ),
              }
            : {}),
        };
      }),
    };
  }

  /** Catre ce departamente poate trimite omul din grupul de departament. */
  private async composeInfo(me: User, conv: ChatConversation): Promise<ComposeInfo> {
    const all = await this.deptRepo.find({ select: ['id', 'name'], order: { name: 'ASC' } });
    const management = this.isAdmin(me) || me.role === UserRole.MANAGER;
    const scope = managerDeptScope(me);
    const options = (scope ? all.filter((d) => scope.includes(d.id)) : all).map((d) => ({
      id: d.id,
      name: d.name,
    }));
    const def = options.some((o) => o.id === conv.departmentId) ? [conv.departmentId!] : [];
    return { multi: management, options, defaultTargetIds: def };
  }

  /** Departamentele care vad mesajul (dupa regulile din chat-routing). */
  private async computeAudience(me: User, targetIds: string[]): Promise<string[]> {
    const depts = await this.deptRepo.find({ select: ['id', 'name'] });
    const byId = new Map(depts.map((d) => [d.id, d.name]));
    const byName = new Map(depts.map((d) => [d.name, d.id]));
    const management = this.isAdmin(me) || me.role === UserRole.MANAGER;
    const from = management ? null : byId.get(me.departmentId || '') || null;
    const aud = new Set<string>();
    for (const t of targetIds) {
      const name = byId.get(t);
      if (!name) continue;
      for (const n of chatAudienceNames(from, name)) {
        const id = byName.get(n);
        if (id) aud.add(id);
      }
    }
    return [...aud];
  }

  /** Mesajul citat trebuie sa fie vizibil in conversatia curenta (altfel e ignorat). */
  private async visibleMessageId(
    conv: ChatConversation,
    messageId: string,
  ): Promise<string | null> {
    if (conv.type === 'DEPARTMENT') {
      const hit = await this.msgRepo
        .createQueryBuilder('m')
        .innerJoin(ChatConversation, 'c', 'c.id = :cid', { cid: conv.id })
        .where(DEPT_FEED_SQL)
        .andWhere('m.id = :mid', { mid: messageId })
        .getCount();
      return hit ? messageId : null;
    }
    const hit = await this.msgRepo.count({ where: { id: messageId, conversationId: conv.id } });
    return hit ? messageId : null;
  }

  private async markRead(conversationId: string, userId: string) {
    await this.readRepo
      .createQueryBuilder()
      .insert()
      .into(ChatRead)
      .values({ conversationId, userId, lastReadAt: new Date() })
      .orUpdate(['last_read_at'], ['conversation_id', 'user_id'])
      .execute();
    await this.notificationRepo
      .createQueryBuilder()
      .update(Notification)
      .set({ isRead: true, readAt: () => 'CURRENT_TIMESTAMP' } as any)
      .where('user_id = :userId AND type = :type AND is_read = false', {
        userId,
        type: NotificationType.CHAT_MESSAGE,
      })
      .andWhere("data->>'conversationId' = :conversationId", { conversationId })
      .execute()
      .catch((err) => this.logger.warn(`Mark chat notifications read failed: ${err?.message}`));
  }

  async sendMessage(
    conversationId: string,
    text: string,
    requester: Requester,
    targetDepartmentIds?: string[],
    replyToId?: string,
  ) {
    const me = await this.loadMe(requester);
    const conv = await this.getConversationOrFail(conversationId);
    const { canWrite } = await this.access(conv, me);
    if (!canWrite) {
      throw new ForbiddenException(
        conv.type === 'ANNOUNCEMENTS'
          ? 'Doar managerii si adminii pot scrie in Anunturi'
          : 'Nu ai acces la aceasta conversatie',
      );
    }
    const clean = (text || '').trim();
    if (!clean) throw new BadRequestException('Mesajul este gol');
    const replyTo = replyToId ? await this.visibleMessageId(conv, replyToId) : null;

    if (conv.type === 'DEPARTMENT') {
      const compose = await this.composeInfo(me, conv);
      const allowed = new Set(compose.options.map((o) => o.id));
      const targets = [
        ...new Set(targetDepartmentIds?.length ? targetDepartmentIds : compose.defaultTargetIds),
      ];
      if (targets.length === 0) throw new BadRequestException('Alege departamentul');
      if (!compose.multi && targets.length > 1) {
        throw new BadRequestException('Poti trimite catre un singur departament');
      }
      if (targets.some((t) => !allowed.has(t))) {
        throw new ForbiddenException('Nu poti trimite catre acest departament');
      }
      const audience = await this.computeAudience(me, targets);
      const now = new Date();
      await this.msgRepo.save(
        this.msgRepo.create({
          conversationId,
          userId: me.id,
          message: clean,
          targetDeptIds: targets,
          audienceDeptIds: audience,
          replyToId: replyTo,
        }),
      );
      const convs = await this.ensureDepartmentConversations(audience);
      if (convs.length) {
        await this.convRepo.update({ id: In(convs.map((c) => c.id)) }, { lastMessageAt: now });
      }
      this.notifyDepartments(me, clean, targets, audience, convs).catch((err) =>
        this.logger.warn(`Chat notification failed: ${err?.message}`),
      );
      return this.getMessages(conversationId, requester);
    }

    await this.msgRepo.save(
      this.msgRepo.create({ conversationId, userId: me.id, message: clean, replyToId: replyTo }),
    );
    conv.lastMessageAt = new Date();
    await this.convRepo.save(conv);

    this.notify(conv, me, clean).catch((err) =>
      this.logger.warn(`Chat notification failed: ${err?.message}`),
    );
    return this.getMessages(conversationId, requester);
  }

  /**
   * Cui ii trimitem notificare (push) pentru un mesaj nou.
   * Inainte: daca omul avea DEJA o notificare de chat necitita pe acea conversatie, nu mai
   * primea nimic - iar cine nu deschidea niciodata chatul nu mai primea push-uri deloc
   * (bug raportat: mesaj in grupul Dispecerat fara niciun raspuns).
   * Acum: fiecare mesaj trimite push, cu o pauza de 2 minute pe conversatie (ca sa nu
   * vina 10 push-uri la 10 mesaje la rand). Notificarile vechi necitite ale aceleiasi
   * conversatii se inlocuiesc cu cea noua (una singura in clopotel).
   */
  private async chatNotifyTargets(pairs: Array<[string, string]>): Promise<string[]> {
    if (pairs.length === 0) return [];
    const userIds = [...new Set(pairs.map(([u]) => u))];
    const unread = await this.notificationRepo
      .createQueryBuilder('n')
      .select('n.id', 'id')
      .addSelect('n.userId', 'userId')
      .addSelect("n.data->>'conversationId'", 'cid')
      // "recent" calculat in baza de date (fara diferente de fus orar intre server si DB)
      .addSelect("n.createdAt > now() - interval '2 minutes'", 'recent')
      .where('n.userId IN (:...userIds)', { userIds })
      .andWhere('n.type = :type', { type: NotificationType.CHAT_MESSAGE })
      .andWhere('n.isRead = false')
      .getRawMany<{ id: string; userId: string; cid: string; recent: boolean }>();
    const wanted = new Set(pairs.map(([u, c]) => `${u}:${c}`));
    const throttled = new Set<string>();
    const superseded: string[] = [];
    for (const r of unread) {
      const key = `${r.userId}:${r.cid}`;
      if (!wanted.has(key)) continue;
      if (r.recent === true || (r.recent as unknown) === 't') throttled.add(key);
      else superseded.push(r.id);
    }
    const targets = pairs.filter(([u, c]) => !throttled.has(`${u}:${c}`)).map(([u]) => u);
    // Notificarea veche (necitita) a conversatiei e inlocuita de cea noua
    const replaceIds = superseded.filter((id) => {
      const r = unread.find((x) => x.id === id)!;
      return targets.includes(r.userId);
    });
    if (replaceIds.length) {
      await this.notificationRepo
        .createQueryBuilder()
        .update(Notification)
        .set({ isRead: true, readAt: () => 'CURRENT_TIMESTAMP' } as any)
        .where('id IN (:...replaceIds)', { replaceIds })
        .execute()
        .catch((err) => this.logger.warn(`Inlocuire notificari chat esuata: ${err?.message}`));
    }
    return [...new Set(targets)];
  }

  private async notify(conv: ChatConversation, author: User, text: string) {
    const ids = await this.recipientsOf(conv, author.id);
    // Semnal in timp real: conversatia se actualizeaza pe loc la toti (si pe celelalte
    // dispozitive ale autorului), chiar daca notificarea e "stransa" cu una necitita
    this.realtime?.emit([...ids, author.id], 'chat', { conversationId: conv.id });
    if (ids.length === 0) return;
    const targets = await this.chatNotifyTargets(ids.map((id) => [id, conv.id]));
    if (targets.length === 0) return;

    let where = 'Mesaj privat';
    if (conv.type === 'ANNOUNCEMENTS') where = 'Anunt nou';
    if (conv.type === 'DEPARTMENT') {
      const dept = await this.deptRepo.findOne({ where: { id: conv.departmentId! } });
      where = `Mesaj in ${dept?.name || 'departament'}`;
    }
    const preview = text.length > 120 ? `${text.slice(0, 117)}...` : text;
    await this.notificationsService.createMany(
      targets.map((userId) => ({
        userId,
        type: NotificationType.CHAT_MESSAGE,
        title: conv.type === 'DIRECT' ? `${author.fullName}` : where,
        message: conv.type === 'DIRECT' ? preview : `${author.fullName}: ${preview}`,
        data: { conversationId: conv.id, url: '/chat' },
        skipEmail: true,
      })),
    );
  }

  /**
   * Notifica departamentele care vad mesajul: angajatii lor, managerul departamentului si
   * managerii care au departamentul alocat. Fiecare primeste notificarea pe grupul pe care
   * il deschide (al departamentului sau), cel mult una necitita pe grup.
   */
  /**
   * Cine vede un mesaj trimis catre departamentele `audience`: angajatii lor, managerul
   * fiecarui departament si managerii care au departamentul alocat.
   * userId -> conversatia (grupul) pe care o deschide omul.
   */
  private async audienceRecipients(
    audience: string[],
    convs: ChatConversation[],
  ): Promise<Map<string, string>> {
    const convOf = new Map(convs.map((c) => [c.departmentId!, c.id]));
    const recipient = new Map<string, string>();
    if (audience.length === 0) return recipient;
    const users = await this.userRepo.find({
      where: { departmentId: In(audience), isActive: true },
      select: ['id', 'departmentId'],
    });
    for (const u of users) recipient.set(u.id, convOf.get(u.departmentId!)!);
    const depts = await this.deptRepo.find({ where: { id: In(audience) } });
    for (const d of depts) {
      if (d.managerId && !recipient.has(d.managerId)) recipient.set(d.managerId, convOf.get(d.id)!);
    }
    const managers = await this.userRepo.find({
      where: { role: UserRole.MANAGER, isActive: true },
    });
    for (const m of managers) {
      const hit = (managerDeptScope(m) || []).find((d) => audience.includes(d));
      if (hit && !recipient.has(m.id)) recipient.set(m.id, convOf.get(hit)!);
    }
    for (const [k, v] of recipient) if (!v) recipient.delete(k);
    return recipient;
  }

  /**
   * "Vazut de": pentru fiecare mesaj, cine trebuia sa-l vada si cine l-a vazut
   * (a deschis grupul dupa ce a fost trimis mesajul).
   */
  private async seenInfo(
    conv: ChatConversation,
    msgs: ChatMessage[],
  ): Promise<Map<string, { seen: Array<{ userId: string; at: Date }>; notSeen: string[] }>> {
    const out = new Map<string, { seen: Array<{ userId: string; at: Date }>; notSeen: string[] }>();
    if (msgs.length === 0 || conv.type === 'DIRECT') return out;
    const audienceCache = new Map<string, Map<string, string>>();
    const audOf = async (m: ChatMessage): Promise<Map<string, string>> => {
      if (conv.type === 'ANNOUNCEMENTS') {
        const key = 'ann';
        if (!audienceCache.has(key)) {
          const users = await this.userRepo.find({ where: { isActive: true }, select: ['id'] });
          audienceCache.set(key, new Map(users.map((u) => [u.id, conv.id])));
        }
        return audienceCache.get(key)!;
      }
      // Mesajele vechi (fara audienta salvata) sunt ale grupului in care au fost scrise
      let audience = m.audienceDeptIds?.length ? m.audienceDeptIds : null;
      if (!audience) {
        const own = await this.convRepo.findOne({ where: { id: m.conversationId } });
        audience = own?.departmentId ? [own.departmentId] : [];
      }
      const key = [...audience].sort().join(',');
      if (!audienceCache.has(key)) {
        const convs = await this.ensureDepartmentConversations(audience);
        audienceCache.set(key, await this.audienceRecipients(audience, convs));
      }
      return audienceCache.get(key)!;
    };
    const perMsg = new Map<string, Map<string, string>>();
    for (const m of msgs) perMsg.set(m.id, await audOf(m));
    const allUsers = new Set<string>();
    const allConvs = new Set<string>();
    for (const map of perMsg.values()) {
      for (const [u, c] of map) {
        allUsers.add(u);
        allConvs.add(c);
      }
    }
    const reads =
      allUsers.size && allConvs.size
        ? await this.readRepo.find({
            where: { userId: In([...allUsers]), conversationId: In([...allConvs]) },
          })
        : [];
    const readAt = new Map(reads.map((r) => [`${r.userId}:${r.conversationId}`, r.lastReadAt]));
    for (const m of msgs) {
      const seen: Array<{ userId: string; at: Date }> = [];
      const notSeen: string[] = [];
      for (const [u, c] of perMsg.get(m.id)!) {
        if (u === m.userId) continue;
        const at = readAt.get(`${u}:${c}`);
        if (at && new Date(at).getTime() >= new Date(m.createdAt).getTime())
          seen.push({ userId: u, at });
        else notSeen.push(u);
      }
      out.set(m.id, { seen, notSeen });
    }
    return out;
  }

  /** Detaliile "Vazut de" pentru un mesaj (autorul, managerii si adminii). */
  async messageSeen(messageId: string, conversationId: string, requester: Requester) {
    const me = await this.loadMe(requester);
    const conv = await this.getConversationOrFail(conversationId);
    const { canRead } = await this.access(conv, me);
    if (!canRead) throw new ForbiddenException('Nu ai acces la aceasta conversatie');
    if (!(await this.visibleMessageId(conv, messageId))) {
      throw new NotFoundException('Mesajul nu a fost gasit');
    }
    const msg = await this.msgRepo.findOne({ where: { id: messageId } });
    if (!msg) throw new NotFoundException('Mesajul nu a fost gasit');
    if (msg.userId !== me.id && !this.isAdmin(me) && me.role !== UserRole.MANAGER) {
      throw new ForbiddenException('Doar autorul, managerii si adminii vad cine a citit');
    }
    const info = (await this.seenInfo(conv, [msg])).get(msg.id) || { seen: [], notSeen: [] };
    const ids = [...info.seen.map((s) => s.userId), ...info.notSeen];
    const users = ids.length
      ? await this.userRepo.find({ where: { id: In(ids) }, relations: ['department'] })
      : [];
    const u = new Map(users.map((x) => [x.id, x]));
    const person = (id: string) => ({
      id,
      name: u.get(id)?.fullName || 'Utilizator',
      department: u.get(id)?.department?.name || null,
    });
    return {
      seen: info.seen
        .map((s) => ({ ...person(s.userId), at: s.at }))
        .sort((a, b) => +new Date(a.at) - +new Date(b.at)),
      notSeen: info.notSeen.map(person).sort((a, b) => a.name.localeCompare(b.name, 'ro')),
    };
  }

  private async notifyDepartments(
    author: User,
    text: string,
    targets: string[],
    audience: string[],
    convs: ChatConversation[],
  ) {
    const recipient = await this.audienceRecipients(audience, convs);
    const depts = await this.deptRepo.find({ where: { id: In(audience) } });
    recipient.delete(author.id);
    const ids = [...recipient.keys()].filter((id) => !!recipient.get(id));
    this.realtime?.emit([...ids, author.id], 'chat', {});
    if (ids.length === 0) return;

    const targetsToNotify = await this.chatNotifyTargets(ids.map((id) => [id, recipient.get(id)!]));
    if (targetsToNotify.length === 0) return;

    const name = new Map(depts.map((d) => [d.id, d.name]));
    const extra = targets.filter((t) => !name.has(t));
    if (extra.length) {
      (await this.deptRepo.find({ where: { id: In(extra) } })).forEach((d) =>
        name.set(d.id, d.name),
      );
    }
    const toLabel =
      targets.length > 3
        ? `${targets.length} departamente`
        : targets.map((t) => name.get(t) || 'departament').join(', ');
    const fromLabel = author.department?.name;
    const title =
      fromLabel && !targets.includes(author.departmentId || '')
        ? `Mesaj: ${fromLabel} → ${toLabel}`
        : `Mesaj in ${toLabel}`;
    const preview = text.length > 120 ? `${text.slice(0, 117)}...` : text;
    await this.notificationsService.createMany(
      targetsToNotify.map((userId) => ({
        userId,
        type: NotificationType.CHAT_MESSAGE,
        title,
        message: `${author.fullName}: ${preview}`,
        data: { conversationId: recipient.get(userId), url: '/chat' },
        skipEmail: true,
      })),
    );
  }

  /** Pune sau scoate o reactie (emoji) la un mesaj. */
  async toggleReaction(
    messageId: string,
    conversationId: string,
    emoji: string,
    requester: Requester,
  ) {
    if (!this.reactionRepo) throw new BadRequestException('Reactiile nu sunt disponibile');
    if (!(CHAT_REACTIONS as readonly string[]).includes(emoji)) {
      throw new BadRequestException('Reactie necunoscuta');
    }
    const me = await this.loadMe(requester);
    const conv = await this.getConversationOrFail(conversationId);
    const { canRead } = await this.access(conv, me);
    if (!canRead) throw new ForbiddenException('Nu ai acces la aceasta conversatie');
    if (!(await this.visibleMessageId(conv, messageId))) {
      throw new NotFoundException('Mesajul nu a fost gasit');
    }
    const existing = await this.reactionRepo.findOne({
      where: { messageId, userId: me.id, emoji },
    });
    if (existing) await this.reactionRepo.remove(existing);
    else {
      await this.reactionRepo
        .createQueryBuilder()
        .insert()
        .into(ChatReaction)
        .values({ messageId, userId: me.id, emoji })
        .orIgnore()
        .execute();
    }
    const ids = await this.recipientsOf(conv, me.id);
    this.realtime?.emit([...ids, me.id], 'chat', { conversationId: conv.id });
    return { ok: true, active: !existing };
  }

  async deleteMessage(messageId: string, requester: Requester) {
    const me = await this.loadMe(requester);
    const msg = await this.msgRepo.findOne({ where: { id: messageId } });
    if (!msg) throw new NotFoundException('Mesajul nu a fost gasit');
    if (msg.userId !== me.id && !this.isAdmin(me)) {
      throw new ForbiddenException('Poti sterge doar mesajele tale');
    }
    await this.reactionRepo?.delete({ messageId: msg.id });
    await this.msgRepo.remove(msg);
    return { ok: true };
  }

  // ============== CONVERSATII PRIVATE ==============

  async startDirect(otherUserId: string, requester: Requester): Promise<ConversationSummary> {
    const me = await this.loadMe(requester);
    if (otherUserId === me.id) throw new BadRequestException('Nu iti poti scrie singur');
    const other = await this.userRepo.findOne({
      where: { id: otherUserId, isActive: true },
      relations: ['department'],
    });
    if (!other) throw new NotFoundException('Utilizatorul nu a fost gasit');
    const key = this.directKey(me.id, other.id);
    await this.convRepo
      .createQueryBuilder()
      .insert()
      .into(ChatConversation)
      .values({ type: 'DIRECT', directKey: key })
      .orIgnore()
      .execute();
    const conv = (await this.convRepo.findOne({ where: { directKey: key } }))!;
    return {
      id: conv.id,
      type: 'DIRECT',
      title: other.fullName,
      subtitle: other.department?.name,
      otherUserId: other.id,
      canWrite: true,
      lastMessageAt: conv.lastMessageAt,
      unreadCount: 0,
    };
  }

  /** Oricine poate scrie oricui: lista tuturor utilizatorilor activi. */
  async listUsers(requester: Requester) {
    const me = await this.loadMe(requester);
    const users = await this.userRepo.find({
      where: { isActive: true },
      relations: ['department'],
      order: { fullName: 'ASC' },
    });
    return users
      .filter((u) => u.id !== me.id)
      .map((u) => ({
        id: u.id,
        fullName: u.fullName,
        role: u.role,
        departmentName: u.department?.name || null,
      }));
  }
}
