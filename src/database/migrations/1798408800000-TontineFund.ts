import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fonds configurable. Uniquement des colonnes ajoutées, avec une valeur par
 * défaut : aucun solde ni versement existant ne change, et l'ancienne version
 * de l'API continue de fonctionner. Relançable.
 */
const COLUMNS = [
  { table: 'config_tontine', column: 'contributionPerShare', definition: 'double NULL' },
  { table: 'config_tontine', column: 'fundEnabled', definition: 'tinyint NOT NULL DEFAULT 0' },
  { table: 'config_tontine', column: 'fundPerShare', definition: 'double NULL' },
  { table: 'deposit', column: 'fundDue', definition: 'double NOT NULL DEFAULT 0' },
  { table: 'deposit', column: 'fundAmount', definition: 'double NOT NULL DEFAULT 0' },
];

export class TontineFund1798408800000 implements MigrationInterface {
  name = 'TontineFund1798408800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { table, column, definition } of COLUMNS) {
      const [existing] = await queryRunner.query(
        `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [table, column],
      );
      if (Number(existing?.cnt ?? 0) > 0) continue;
      await queryRunner.query(
        `ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { table, column } of [...COLUMNS].reverse()) {
      await queryRunner.query(`ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``);
    }
  }
}
