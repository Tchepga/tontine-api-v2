import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Une base créée avant les migrations stocke les montants en INT : MySQL
 * arrondit alors les centimes. Passe ces colonnes en DOUBLE, comme les entités.
 * Relançable : une colonne déjà en DOUBLE n'est pas touchée.
 */
const COLUMNS = [
  { table: 'deposit', column: 'amount', definition: 'double NOT NULL' },
  { table: 'cash_flow', column: 'amount', definition: 'double NOT NULL' },
  { table: 'cash_flow', column: 'dividendes', definition: 'double NOT NULL' },
  { table: 'loan', column: 'amount', definition: 'double NOT NULL' },
  { table: 'loan', column: 'interestRate', definition: 'double NULL' },
];

export class AmountsToDouble1798405200000 implements MigrationInterface {
  name = 'AmountsToDouble1798405200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { table, column, definition } of COLUMNS) {
      const [current] = await queryRunner.query(
        `SELECT DATA_TYPE AS type FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [table, column],
      );
      if (!current || current.type === 'double') continue;
      await queryRunner.query(
        `ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ${definition}`,
      );
    }
  }

  /**
   * Sans effet : revenir en INT perdrait les centimes, et l'ancienne version
   * de l'API fonctionne aussi avec des colonnes DOUBLE.
   */
  public async down(): Promise<void> {}
}
