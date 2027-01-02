import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';
import { environment } from 'src/shared/config';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly resend: Resend | null;

  constructor() {
    const apiKey = environment.mailConfig.apiKey;
    this.resend = apiKey ? new Resend(apiKey) : null;
  }

  isConfigured(): boolean {
    return (
      !!this.resend &&
      !!environment.mailConfig.fromEmail &&
      environment.mailConfig.enabled
    );
  }

  async sendRegistrationWelcomeEmail(params: {
    to: string;
    firstname: string;
    lastname: string;
    username: string;
  }): Promise<boolean> {
    if (!this.isConfigured() || !this.resend) {
      this.logger.warn(
        'Resend non configuré — email de bienvenue non envoyé pour %s',
        params.to,
      );
      return false;
    }

    const subject = 'Bienvenue sur Tontine — vos identifiants de connexion';
    const text = [
      `Bonjour ${params.firstname} ${params.lastname},`,
      '',
      'Votre inscription en tant que président de tontine est confirmée.',
      '',
      'Pour vous connecter à l’application :',
      `• Nom d’utilisateur : ${params.username}`,
      '• Mot de passe : celui que vous avez choisi lors de l’inscription',
      '',
      'Le nom d’utilisateur est généré automatiquement à partir de votre prénom et nom',
      '(minuscules, sans accents, séparés par un point, ex. jean.dupont).',
      '',
      'Conservez cet email pour retrouver votre identifiant.',
      '',
      'À bientôt sur Tontine !',
    ].join('\n');

    const html = `
      <p>Bonjour <strong>${params.firstname} ${params.lastname}</strong>,</p>
      <p>Votre inscription en tant que président de tontine est confirmée.</p>
      <p><strong>Pour vous connecter à l’application :</strong></p>
      <ul>
        <li><strong>Nom d’utilisateur :</strong> ${params.username}</li>
        <li><strong>Mot de passe :</strong> celui que vous avez choisi lors de l’inscription</li>
      </ul>
      <p>
        Le nom d’utilisateur est généré automatiquement à partir de votre prénom et nom
        (minuscules, sans accents, séparés par un point, ex. <code>jean.dupont</code>).
      </p>
      <p>Conservez cet email pour retrouver votre identifiant.</p>
      <p>À bientôt sur Tontine !</p>
    `;

    try {
      const { error } = await this.resend.emails.send({
        from: environment.mailConfig.fromEmail,
        to: params.to,
        subject,
        html,
        text,
      });

      if (error) {
        this.logger.error(
          `Échec envoi email Resend à ${params.to}: ${error.message}`,
        );
        return false;
      }

      return true;
    } catch (error) {
      this.logger.error(
        `Échec envoi email de bienvenue à ${params.to}`,
        error instanceof Error ? error.stack : error,
      );
      return false;
    }
  }

  async sendPasswordResetEmail(params: {
    to: string;
    username: string;
    resetToken: string;
  }): Promise<boolean> {
    if (!this.isConfigured() || !this.resend) {
      this.logger.warn(
        'Resend non configuré — email de réinitialisation non envoyé pour %s',
        params.to,
      );
      return false;
    }

    const subject = 'Réinitialisation de votre mot de passe Tontine';
    const text = [
      `Bonjour,`,
      '',
      'Vous avez demandé la réinitialisation de votre mot de passe.',
      '',
      `Nom d'utilisateur : ${params.username}`,
      `Token de réinitialisation (valide 1 h) : ${params.resetToken}`,
      '',
      'Utilisez ce token avec POST /api/auth/reset-password pour définir un nouveau mot de passe.',
    ].join('\n');

    const html = `
      <p>Bonjour,</p>
      <p>Vous avez demandé la réinitialisation de votre mot de passe.</p>
      <p><strong>Nom d'utilisateur :</strong> ${params.username}</p>
      <p><strong>Token de réinitialisation</strong> (valide 1 h) :</p>
      <p><code>${params.resetToken}</code></p>
      <p>Utilisez ce token avec <code>POST /api/auth/reset-password</code> pour définir un nouveau mot de passe.</p>
    `;

    try {
      const { error } = await this.resend.emails.send({
        from: environment.mailConfig.fromEmail,
        to: params.to,
        subject,
        html,
        text,
      });

      if (error) {
        this.logger.error(
          `Échec envoi email Resend à ${params.to}: ${error.message}`,
        );
        return false;
      }

      return true;
    } catch (error) {
      this.logger.error(
        `Échec envoi email de réinitialisation à ${params.to}`,
        error instanceof Error ? error.stack : error,
      );
      return false;
    }
  }

  /** Texte seul : les noms saisis par les membres n'y deviennent pas du HTML. */
  async sendMemberReportEmail(params: {
    to: string;
    firstname: string;
    tontineTitle: string;
    reason: string;
    contestDays: number;
  }): Promise<boolean> {
    if (!this.isConfigured() || !this.resend) {
      this.logger.warn('Resend non configuré : e-mail de signalement non envoyé');
      return false;
    }
    const text = [
      `Bonjour ${params.firstname},`,
      '',
      `Le bureau de la tontine « ${params.tontineTitle} » a enregistré un signalement vous concernant. Motif : ${params.reason}.`,
      '',
      `Dans ${params.contestDays} jours, si le président d'une autre tontine veut vous y ajouter, il verra que votre profil compte un signalement, une exclusion ou une sanction. Il ne verra ni le motif, ni la tontine.`,
      '',
      "Si vous n'êtes pas d'accord, contestez dans l'application Thoua : Compte, puis « Signalements vous concernant ». Il ne comptera plus tant qu'un autre membre du bureau n'aura pas répondu. S'il le maintient, vous pourrez demander à Thoua de trancher.",
    ].join('\n');
    const { error } = await this.resend.emails.send({
      from: environment.mailConfig.fromEmail,
      to: params.to,
      subject: 'Thoua : un signalement vous concerne',
      text,
    });
    if (error) {
      this.logger.error(`Échec de l'e-mail de signalement : ${error.message}`);
    }
    return !error;
  }

  /** Recours à examiner par l'éditeur. Le texte reste en base. */
  async sendReportAppealEmail(reportId: number): Promise<boolean> {
    if (!this.isConfigured() || !this.resend) {
      this.logger.warn(`Resend non configuré : recours ${reportId} à examiner`);
      return false;
    }
    const { error } = await this.resend.emails.send({
      from: environment.mailConfig.fromEmail,
      to: environment.mailConfig.supportEmail,
      subject: `Thoua : recours sur le signalement n° ${reportId}`,
      text: `Un membre demande à Thoua de réexaminer le signalement n° ${reportId}. Il ne compte plus dans l'avertissement aux autres tontines tant que vous n'avez pas décidé. Les explications sont dans la table member_report.`,
    });
    if (error) {
      this.logger.error(`Échec de l'e-mail de recours : ${error.message}`);
    }
    return !error;
  }
}
