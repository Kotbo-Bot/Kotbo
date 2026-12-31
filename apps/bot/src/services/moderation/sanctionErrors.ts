import * as m from '../../lib/paraglide/messages.js';
import { LocalizedError } from '../../utils/userFacingError.js';

/**
 * Sanction appliquée sur Discord mais absente du casier. Son message le dit, pour que
 * le modérateur ne sanctionne pas une deuxième fois.
 */
export class SanctionNotRecordedError extends LocalizedError {
  constructor(temporaryBan = false) {
    super((locale) => (temporaryBan ? m.b1_record_failed_tempban_desc({}, { locale }) : m.b1_record_failed_desc({}, { locale })));
  }
}
