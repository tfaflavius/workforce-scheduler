import { MigrationInterface, QueryRunner } from 'typeorm';

/** Tura noua de 12 ore: Zi 10:00-22:00. */
export class ShiftZi10221772800000000 implements MigrationInterface {
  name = 'ShiftZi10221772800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO shift_types (name, shift_pattern, start_time, end_time, duration_hours, is_night_shift, display_order)
      SELECT 'Zi 10-22', 'SHIFT_12H', '10:00:00', '22:00:00', 12.00, false,
             COALESCE((SELECT MAX(display_order) FROM shift_types), 0) + 1
      WHERE NOT EXISTS (SELECT 1 FROM shift_types WHERE name = 'Zi 10-22')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Se sterge doar daca nu e folosita in niciun program
    await queryRunner.query(`
      DELETE FROM shift_types st
      WHERE st.name = 'Zi 10-22'
        AND NOT EXISTS (SELECT 1 FROM schedule_assignments sa WHERE sa.shift_type_id = st.id)
    `);
  }
}
