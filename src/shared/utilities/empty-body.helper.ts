import type { NestFastifyApplication } from '@nestjs/platform-fastify';

/**
 * L'application mobile envoie « Content-Type: application/json » sur toutes ses
 * requêtes, y compris sans contenu (clôturer, désactiver, confirmer un pot…).
 * Fastify les refuse alors en 400 avant d'atteindre la route. Sans contenu,
 * l'en-tête ne décrit rien : on le retire. Les routes qui attendent un contenu
 * restent protégées par leur validation.
 */
export function acceptEmptyJsonBody(app: NestFastifyApplication): void {
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const headers = request.raw.headers;
      const length = headers['content-length'];
      if (
        headers['transfer-encoding'] === undefined &&
        (length === undefined || Number(length) === 0)
      ) {
        delete headers['content-type'];
      }
      done();
    });
}
