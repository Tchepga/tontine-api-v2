import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ancienneté des membres. Ajoute une table vide : tant qu'elle l'est, aucune
 * part ne change.
 */
export class MemberSeniority1798833600000 implements MigrationInterface {
  name = 'MemberSeniority1798833600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`member_seniority\` (
        \`tontineId\` int NOT NULL,
        \`memberId\` int NOT NULL,
        \`years\` int NOT NULL DEFAULT 1,
        \`openingCapital\` double NOT NULL DEFAULT 0,
        PRIMARY KEY (\`tontineId\`, \`memberId\`),
        CONSTRAINT \`FK_seniority_tontine\` FOREIGN KEY (\`tontineId\`) REFERENCES \`tontine\` (\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`FK_seniority_member\` FOREIGN KEY (\`memberId\`) REFERENCES \`member\` (\`id\`) ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE `member_seniority`');
  }
}
