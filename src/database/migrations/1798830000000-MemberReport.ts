import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLE = 'member_report';

/**
 * Signalements de membres. Uniquement une nouvelle table. Si une table du même
 * nom mais d'une autre structure existe déjà, elle est mise de côté avec ses
 * lignes. Relançable.
 */
export class MemberReport1798830000000 implements MigrationInterface {
  name = 'MemberReport1798830000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn(TABLE, 'sanctionId')) return;
    if (await queryRunner.hasTable(TABLE)) {
      // Échoue sans rien toucher si une ancienne copie existe déjà.
      await queryRunner.query(
        `RENAME TABLE \`${TABLE}\` TO \`${TABLE}_ancien\``,
      );
    }
    await queryRunner.query(`
      CREATE TABLE \`${TABLE}\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`reason\` varchar(20) NOT NULL,
        \`description\` varchar(500) NULL,
        \`excluded\` tinyint NOT NULL DEFAULT 0,
        \`createdAt\` datetime NOT NULL,
        \`withdrawnAt\` datetime NULL,
        \`shareFrom\` datetime NULL,
        \`contestedAt\` datetime NULL,
        \`contestation\` varchar(500) NULL,
        \`maintainedAt\` datetime NULL,
        \`tontineId\` int NOT NULL,
        \`memberId\` int NOT NULL,
        \`authorId\` int NOT NULL,
        \`withdrawnById\` int NULL,
        \`maintainedById\` int NULL,
        \`sanctionId\` int NULL,
        PRIMARY KEY (\`id\`),
        CONSTRAINT \`FK_member_report_tontine\` FOREIGN KEY (\`tontineId\`) REFERENCES \`tontine\` (\`id\`),
        CONSTRAINT \`FK_member_report_member\` FOREIGN KEY (\`memberId\`) REFERENCES \`member\` (\`id\`),
        CONSTRAINT \`FK_member_report_author\` FOREIGN KEY (\`authorId\`) REFERENCES \`member\` (\`id\`),
        CONSTRAINT \`FK_member_report_withdrawn_by\` FOREIGN KEY (\`withdrawnById\`) REFERENCES \`member\` (\`id\`),
        CONSTRAINT \`FK_member_report_maintained_by\` FOREIGN KEY (\`maintainedById\`) REFERENCES \`member\` (\`id\`)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`${TABLE}\``);
  }
}
