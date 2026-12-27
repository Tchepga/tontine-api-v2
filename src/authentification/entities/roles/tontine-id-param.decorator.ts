import { SetMetadata } from '@nestjs/common';

export const TONTINE_ID_PARAM_KEY = 'tontineIdParam';

/**
 * Indique le paramètre d'URL qui contient l'ID de la tontine visée.
 * RolesGuard vérifie alors les rôles sur CETTE tontine, et non sur celle
 * annoncée par le client dans le header `tontine-id`.
 */
export const TontineIdParam = (param: string) =>
  SetMetadata(TONTINE_ID_PARAM_KEY, param);
