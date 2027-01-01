import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Rappels de cotisation (actifs) et remise du pot (inactive). Uniquement des
 * ajouts : aucun solde ni versement existant ne change, et l'ancienne version
 * de l'API continue de fonctionner. Relançable.
 */
const COLUMNS = [
  { column: 'reminderMissingDepositsEnabled', definition: 'tinyint NOT NULL DEFAULT 1' },
  { column: 'reminderDaysBefore', definition: 'int NOT NULL DEFAULT 3' },
  { column: 'potDistributionEnabled', definition: 'tinyint NOT NULL DEFAULT 0' },
];

export class PotDistributionAndReminders1798819200000
  implements MigrationInterface
{
  name = 'PotDistributionAndReminders1798819200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { column, definition } of COLUMNS) {
      const [existing] = await queryRunner.query(
        `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'config_tontine' AND COLUMN_NAME = ?`,
        [column],
      );
      if (Number(existing?.cnt ?? 0) > 0) continue;
      await queryRunner.query(
        `ALTER TABLE \`config_tontine\` ADD COLUMN \`${column}\` ${definition}`,
      );
    }
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`pot_distribution\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`amount\` double NOT NULL,
        \`currency\` varchar(255) NOT NULL,
        \`period\` datetime NOT NULL,
        \`distributedAt\` datetime NOT NULL,
        \`confirmedAt\` datetime NULL,
        \`notes\` varchar(255) NULL,
        \`recipientId\` int NOT NULL,
        \`distributedById\` int NULL,
        \`cashFlowId\` int NOT NULL,
        PRIMARY KEY (\`id\`),
        CONSTRAINT \`FK_pot_recipient\` FOREIGN KEY (\`recipientId\`) REFERENCES \`member\` (\`id\`),
        CONSTRAINT \`FK_pot_distributed_by\` FOREIGN KEY (\`distributedById\`) REFERENCES \`member\` (\`id\`),
        CONSTRAINT \`FK_pot_cash_flow\` FOREIGN KEY (\`cashFlowId\`) REFERENCES \`cash_flow\` (\`id\`)
      )
    `);
  }

  /** Les soldes déjà diminués par une remise ne sont pas recalculés. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS `pot_distribution`');
    for (const { column } of [...COLUMNS].reverse()) {
      await queryRunner.query(
        `ALTER TABLE \`config_tontine\` DROP COLUMN \`${column}\``,
      );
    }
  }
}
