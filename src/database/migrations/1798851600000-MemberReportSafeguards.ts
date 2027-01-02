import { MigrationInterface, QueryRunner } from 'typeorm';

const REPORT = 'member_report';
const CHECK = 'member_warning_check';

/** Recours auprès de Thoua et trace des vérifications. Ajouts seuls. Relançable. */
export class MemberReportSafeguards1798851600000 implements MigrationInterface {
  name = 'MemberReportSafeguards1798851600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasColumn(REPORT, 'appealedAt'))) {
      await queryRunner.query(`
        ALTER TABLE \`${REPORT}\`
          ADD \`appealedAt\` datetime NULL,
          ADD \`appeal\` varchar(500) NULL,
          ADD \`appealRejectedAt\` datetime NULL
      `);
    }
    if (await queryRunner.hasColumn(CHECK, 'viewerId')) return;
    // Échoue si une autre table porte déjà ce nom, au lieu de l'ignorer.
    await queryRunner.query(`
      CREATE TABLE \`${CHECK}\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`createdAt\` datetime NOT NULL,
        \`tontineId\` int NOT NULL,
        \`viewerId\` int NOT NULL,
        \`memberId\` int NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`IDX_member_warning_check_viewer\` (\`viewerId\`, \`createdAt\`),
        CONSTRAINT \`FK_member_warning_check_tontine\` FOREIGN KEY (\`tontineId\`) REFERENCES \`tontine\` (\`id\`),
        CONSTRAINT \`FK_member_warning_check_viewer\` FOREIGN KEY (\`viewerId\`) REFERENCES \`member\` (\`id\`),
        CONSTRAINT \`FK_member_warning_check_member\` FOREIGN KEY (\`memberId\`) REFERENCES \`member\` (\`id\`)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`${CHECK}\``);
    await queryRunner.query(
      `ALTER TABLE \`${REPORT}\` DROP \`appealedAt\`, DROP \`appeal\`, DROP \`appealRejectedAt\``,
    );
  }
}
