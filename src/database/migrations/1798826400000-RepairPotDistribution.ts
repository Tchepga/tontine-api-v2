import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = 'pot_distribution';
const OLD_TABLE = 'pot_distribution_ancien';

/**
 * En production, une table `pot_distribution` d'une première version existait
 * déjà, sans `cashFlowId` : PotDistributionAndReminders l'a laissée telle
 * quelle et le calcul du solde échouait. L'ancienne table est renommée, avec
 * ses lignes, et la bonne est créée. Aucun solde ni versement ne change.
 * Sans effet si la table est déjà correcte.
 */
export class RepairPotDistribution1798826400000 implements MigrationInterface {
  name = 'RepairPotDistribution1798826400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn(TABLE, 'cashFlowId')) return;
    if (await queryRunner.hasTable(TABLE)) {
      // Échoue sans rien toucher si une ancienne copie existe déjà.
      await queryRunner.query(`RENAME TABLE \`${TABLE}\` TO \`${OLD_TABLE}\``);
    }
    await queryRunner.query(`
      CREATE TABLE \`${TABLE}\` (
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

  public async down(): Promise<void> {
    // La structure d'avant ne fonctionnait pas : rien à rétablir.
  }
}
