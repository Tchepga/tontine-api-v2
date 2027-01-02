import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Le rapport de clôture dépasse 255 caractères. Élargit seulement la colonne :
 * aucun rapport existant ne change.
 */
export class ReportContentText1798837200000 implements MigrationInterface {
  name = 'ReportContentText1798837200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE `rapport_meeting` MODIFY `content` text NOT NULL',
    );
  }

  /** Rien à défaire : revenir à 255 caractères couperait des rapports. */
  public async down(): Promise<void> {}
}
