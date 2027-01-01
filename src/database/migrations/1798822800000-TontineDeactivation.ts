import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Trace de la désactivation d'une tontine : quand et par qui. Uniquement des
 * ajouts : l'ancienne version de l'API continue de fonctionner. Relançable.
 */
export class TontineDeactivation1798822800000 implements MigrationInterface {
  name = 'TontineDeactivation1798822800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const exists = async (sql: string, name: string) =>
      Number((await queryRunner.query(sql, [name]))[0]?.cnt ?? 0) > 0;
    const columnSql = `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tontine' AND COLUMN_NAME = ?`;

    for (const [column, type] of [
      ['deactivatedAt', 'datetime'],
      ['deactivatedById', 'int'],
    ]) {
      if (!(await exists(columnSql, column))) {
        await queryRunner.query(
          `ALTER TABLE \`tontine\` ADD COLUMN \`${column}\` ${type} NULL`,
        );
      }
    }
    const constraintSql = `SELECT COUNT(*) AS cnt FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tontine' AND CONSTRAINT_NAME = ?`;
    if (!(await exists(constraintSql, 'FK_tontine_deactivated_by'))) {
      await queryRunner.query(`
        ALTER TABLE \`tontine\`
          ADD CONSTRAINT \`FK_tontine_deactivated_by\`
            FOREIGN KEY (\`deactivatedById\`) REFERENCES \`member\` (\`id\`)
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `tontine` DROP FOREIGN KEY `FK_tontine_deactivated_by`',
    );
    await queryRunner.query(
      'ALTER TABLE `tontine` DROP COLUMN `deactivatedById`, DROP COLUMN `deactivatedAt`',
    );
  }
}
