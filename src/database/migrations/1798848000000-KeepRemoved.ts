import { MigrationInterface, QueryRunner } from 'typeorm';

/** Date et auteur des suppressions. Uniquement des ajouts. Relançable. */
const TABLES = [
  'deposit',
  'pot_distribution',
  'sanction',
  'rapport_meeting',
  'event',
];

export class KeepRemoved1798848000000 implements MigrationInterface {
  name = 'KeepRemoved1798848000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      for (const [column, type] of [
        ['deletedAt', 'datetime'],
        ['deletedById', 'int'],
      ]) {
        const [existing] = await queryRunner.query(
          `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
          [table, column],
        );
        if (Number(existing?.cnt ?? 0) > 0) continue;
        await queryRunner.query(
          `ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${type} NULL`,
        );
      }
    }
  }

  /**
   * Attention : sans ces colonnes, les éléments supprimés réapparaissent et
   * comptent de nouveau dans les soldes.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await queryRunner.query(
        `ALTER TABLE \`${table}\` DROP COLUMN \`deletedById\`, DROP COLUMN \`deletedAt\``,
      );
    }
  }
}
