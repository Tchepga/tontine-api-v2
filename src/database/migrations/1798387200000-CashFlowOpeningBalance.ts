import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Solde reporté lors du redémarrage d'une tontine clôturée. Il était perdu dès
 * que le solde était recalculé à partir des versements.
 */
export class CashFlowOpeningBalance1798387200000 implements MigrationInterface {
  name = 'CashFlowOpeningBalance1798387200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const existing = await queryRunner.query(`
      SELECT COUNT(*) AS cnt
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'cash_flow'
        AND COLUMN_NAME = 'openingBalance'
    `);
    if (Number(existing[0]?.cnt ?? 0) === 0) {
      // La valeur par défaut laisse fonctionner l'ancienne version de l'API.
      await queryRunner.query(`
        ALTER TABLE \`cash_flow\`
          ADD COLUMN \`openingBalance\` double NOT NULL DEFAULT 0
      `);
    }

    // Tontines déjà redémarrées dont le report est encore intact : aucun
    // versement validé et solde égal à celui de la clôture. Les autres soldes
    // ne sont pas modifiés, car le choix de reporter n'a pas été enregistré.
    // Sans effet si on la relance.
    await queryRunner.query(`
      UPDATE \`cash_flow\` c
      INNER JOIN \`tontine\` t ON t.\`cashFlowId\` = c.\`id\`
      INNER JOIN \`tontine\` p ON p.\`id\` = t.\`parentTontineId\`
      SET c.\`openingBalance\` = c.\`amount\`
      WHERE ABS(
          c.\`amount\` - CAST(
            JSON_UNQUOTE(
              JSON_EXTRACT(p.\`closureSnapshot\`, '$.remainingBalance')
            ) AS DECIMAL(20, 4)
          )
        ) < 0.01
        AND NOT EXISTS (
          SELECT 1 FROM \`deposit\` d
          WHERE d.\`cashFlowId\` = c.\`id\` AND d.\`status\` = 'VALIDATED'
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `cash_flow` DROP COLUMN `openingBalance`',
    );
  }
}
