import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ce qui a été rendu avant le départ de la tontine. Colonne vide au début, sans
 * effet sur les soldes ni sur les parts.
 */
export class OpeningHistory1798840800000 implements MigrationInterface {
  name = 'OpeningHistory1798840800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `tontine` ADD COLUMN `openingHistory` json NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `tontine` DROP COLUMN `openingHistory`',
    );
  }
}
