import { MigrationInterface, QueryRunner } from 'typeorm';

const COLUMN = 'savingsChallengeEnabled';

/** Une colonne propre à chaque table la distingue d'une ancienne du même nom. */
const TABLES = [
  {
    table: 'savings_challenge',
    column: 'firstAmount',
    definition: `
      \`id\` int NOT NULL AUTO_INCREMENT,
      \`title\` varchar(80) NOT NULL,
      \`firstAmount\` double NOT NULL,
      \`increment\` double NOT NULL,
      \`stepCount\` int NOT NULL,
      \`rhythm\` varchar(10) NOT NULL,
      \`startDate\` date NOT NULL,
      \`currency\` varchar(255) NOT NULL,
      \`createdAt\` datetime NOT NULL,
      \`stoppedAt\` datetime NULL,
      \`tontineId\` int NOT NULL,
      \`createdById\` int NOT NULL,
      PRIMARY KEY (\`id\`),
      CONSTRAINT \`FK_savings_challenge_tontine\` FOREIGN KEY (\`tontineId\`) REFERENCES \`tontine\` (\`id\`),
      CONSTRAINT \`FK_savings_challenge_created_by\` FOREIGN KEY (\`createdById\`) REFERENCES \`member\` (\`id\`)`,
  },
  {
    table: 'savings_challenge_participant',
    column: 'challengeId',
    definition: `
      \`id\` int NOT NULL AUTO_INCREMENT,
      \`challengeId\` int NOT NULL,
      \`memberId\` int NOT NULL,
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`UQ_savings_participant\` (\`challengeId\`, \`memberId\`),
      CONSTRAINT \`FK_savings_participant_challenge\` FOREIGN KEY (\`challengeId\`) REFERENCES \`savings_challenge\` (\`id\`),
      CONSTRAINT \`FK_savings_participant_member\` FOREIGN KEY (\`memberId\`) REFERENCES \`member\` (\`id\`)`,
  },
  {
    table: 'savings_challenge_step',
    column: 'participantId',
    definition: `
      \`id\` int NOT NULL AUTO_INCREMENT,
      \`step\` int NOT NULL,
      \`checkedAt\` datetime NOT NULL,
      \`participantId\` int NOT NULL,
      PRIMARY KEY (\`id\`),
      UNIQUE KEY \`UQ_savings_step\` (\`participantId\`, \`step\`),
      CONSTRAINT \`FK_savings_step_participant\` FOREIGN KEY (\`participantId\`) REFERENCES \`savings_challenge_participant\` (\`id\`) ON DELETE CASCADE`,
  },
];

/**
 * Défis d'épargne, inactifs par défaut. Uniquement des ajouts : ni solde ni
 * versement ne change. Une table du même nom mais d'une autre structure est
 * mise de côté avec ses lignes. Relançable.
 */
export class SavingsChallenge1798833600000 implements MigrationInterface {
  name = 'SavingsChallenge1798833600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn('config_tontine', COLUMN))) {
      await queryRunner.query(
        `ALTER TABLE \`config_tontine\` ADD COLUMN \`${COLUMN}\` tinyint NOT NULL DEFAULT 0`,
      );
    }
    for (const { table, column, definition } of TABLES) {
      if (await queryRunner.hasColumn(table, column)) continue;
      if (await queryRunner.hasTable(table)) {
        // Échoue sans rien toucher si une ancienne copie existe déjà.
        await queryRunner.query(
          `RENAME TABLE \`${table}\` TO \`${table}_ancien\``,
        );
      }
      await queryRunner.query(`CREATE TABLE \`${table}\` (${definition})`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { table } of [...TABLES].reverse()) {
      await queryRunner.query(`DROP TABLE IF EXISTS \`${table}\``);
    }
    await queryRunner.query(
      `ALTER TABLE \`config_tontine\` DROP COLUMN \`${COLUMN}\``,
    );
  }
}
