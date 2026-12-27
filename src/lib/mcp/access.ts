// Which AI clients may read full text through /api/mcp.
// שחר, 27.12.2026: report text must not reach Meta, so Muse gets a censored
// brief only. This is an allowlist on purpose: Muse registered again under a
// new id, or any client added later, starts censored until it is named here.

const FULL_ACCESS_CLIENTS: readonly string[] = [
  'c63b00ed-fe4f-4cff-ac90-67c3b752c649', // Claude
  '76dd974f-b80e-454e-a0da-bac7efb6ce08', // ChatGPT
];

/** `clientId` comes from the verified token (see verifyMcpToken), never from the request body. */
export function hasFullMcpAccess(clientId: string | null | undefined): boolean {
  return Boolean(clientId) && FULL_ACCESS_CLIENTS.includes(clientId as string);
}
