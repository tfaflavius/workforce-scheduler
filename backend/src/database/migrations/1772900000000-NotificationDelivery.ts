import { MigrationInterface, QueryRunner } from 'typeorm';

/** Livrare notificari: statusul push pe notificare + ultima livrare reusita pe dispozitiv. */
export class NotificationDelivery1772900000000 implements MigrationInterface {
  name = 'NotificationDelivery1772900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "push_status" varchar(20) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "push_at" TIMESTAMP WITH TIME ZONE NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "push_subscriptions" ADD COLUMN IF NOT EXISTS "last_success_at" TIMESTAMP WITH TIME ZONE NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "push_subscriptions" ADD COLUMN IF NOT EXISTS "last_error" text NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "push_subscriptions" DROP COLUMN IF EXISTS "last_error"`);
    await queryRunner.query(
      `ALTER TABLE "push_subscriptions" DROP COLUMN IF EXISTS "last_success_at"`,
    );
    await queryRunner.query(`ALTER TABLE "notifications" DROP COLUMN IF EXISTS "push_at"`);
    await queryRunner.query(`ALTER TABLE "notifications" DROP COLUMN IF EXISTS "push_status"`);
  }
}
