import * as fs from 'fs';
import { basename } from 'path';

export const RAPPORT_UPLOAD_DIR = 'upload/rapports/';

/** Enregistre une pièce jointe et renvoie son nom dans le dossier. */
export async function saveRapportFile(
  originalName: string,
  content: Buffer,
): Promise<string> {
  // Le nom vient du client : ne jamais le laisser désigner un autre fichier.
  const fileName = `${Date.now()}-${basename(originalName)}`;
  await fs.promises.mkdir(RAPPORT_UPLOAD_DIR, { recursive: true });
  await fs.promises.writeFile(`./${RAPPORT_UPLOAD_DIR}${fileName}`, content);
  return fileName;
}

/**
 * L'app nomme le fichier d'après cet en-tête, et l'ouvre selon son extension.
 * Un en-tête n'accepte que de l'ASCII.
 */
export const attachmentDisposition = (fileName: string) =>
  `attachment; filename="${basename(fileName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w.\- ]/g, '_')}"`;
