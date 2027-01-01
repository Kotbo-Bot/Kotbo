import { describe, expect, test } from 'bun:test';
import { commandLines } from '../../commands/utility/help';
import { fetchPublicStatus, WebhookUrlError } from '../../services/integrations/outgoingWebhookSecurity';

describe('/help : liste d\'une catégorie', () => {
  const commands = Array.from({ length: 80 }, (_, i) => ({ name: `commande-${i}`, description: 'x'.repeat(90) }));

  test('une longue liste s\'arrête avant la limite et annonce le reste', () => {
    const text = commandLines(commands, 'fr');
    const shown = text.split('\n').length - 1;
    expect(text.length).toBeLessThan(3600);
    expect(text.split('\n').at(-1)).toContain(String(commands.length - shown));
  });

  test('une courte liste est complète', () => {
    expect(commandLines(commands.slice(0, 3), 'fr').split('\n')).toHaveLength(3);
  });
});

describe('/status : adresses internes', () => {
  test.each(['http://127.0.0.1/', 'http://169.254.169.254/', 'http://[::1]/', 'https://10.0.0.1/'])('%s est refusée', async (address) => {
    await expect(fetchPublicStatus(new URL(address), AbortSignal.timeout(1000))).rejects.toBeInstanceOf(WebhookUrlError);
  });
});
