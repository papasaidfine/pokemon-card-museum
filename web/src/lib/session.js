// Who is signed in. Read once before the app is mounted; signing in or out reloads the
// page, so nothing loaded for one account is ever shown to the next.

/** @type {{user: {id: number, username: string, role: string, managed: boolean} | null, ready: boolean}} */
export const session = { user: null, ready: true };

export async function loadSession() {
  try {
    Object.assign(session, await (await fetch('/api/session')).json());
  } catch {
    // The app is unreachable; the sign-in page will say so when it is used.
  }
  return session;
}

export const isAdmin = () => session.user?.role === 'admin';

/** @returns {Promise<number>} the HTTP status when signing in did not work */
export async function signIn(username, password) {
  const response = await fetch('/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!response.ok) return response.status;
  location.reload();
  return 200;
}

export async function signOut() {
  await fetch('/api/session', { method: 'DELETE' });
  location.hash = '';
  location.reload();
}
