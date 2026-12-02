import { useState, type FormEvent } from 'react';
import type { AdminAuthUser } from '../types';

export function AdminLogin({ onLoginSuccess }: {
  onLoginSuccess: (user: AdminAuthUser, token: string) => void;
}) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError('');
    setPending(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: form.get('username'), password: form.get('password') }),
      });
      const data = await response.json();
      if (response.ok) onLoginSuccess(data.user, '');
      else if (response.status === 503) setError('ಕೇಸ್‌ವರ್ಕರ್ ಖಾತೆಯನ್ನು ಮೊದಲು ಸಂರಚಿಸಿ.');
      else if (response.status === 429) setError('ಒಂದು ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.');
      else setError('ಬಳಕೆದಾರರ ಹೆಸರು ಅಥವಾ ಗುಪ್ತಪದ ತಪ್ಪಾಗಿದೆ.');
    } catch {
      setError('ಕಚೇರಿ ಸರ್ವರ್ ಸಂಪರ್ಕ ಸಾಧ್ಯವಾಗಲಿಲ್ಲ.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center bg-amber-50 p-4 font-kannada">
      <form onSubmit={signIn} className="w-full max-w-md space-y-4 rounded-xl border border-stone-300 bg-white p-6">
        <h1 className="text-xl font-bold">ಕ್ಷೇತ್ರ ಶಿಕ್ಷಣಾಧಿಕಾರಿಗಳ ಕಾರ್ಯಾಲಯ, ಭದ್ರಾವತಿ</h1>
        <h2 className="font-semibold">ಕೇಸ್‌ವರ್ಕರ್ ಲಾಗಿನ್</h2>
        <label className="block">
          ಬಳಕೆದಾರರ ಹೆಸರು
          <input className="mt-1 block w-full rounded border p-2" name="username" autoComplete="username" required />
        </label>
        <label className="block">
          ಗುಪ್ತಪದ
          <input className="mt-1 block w-full rounded border p-2" name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button className="rounded bg-stone-900 px-4 py-2 text-white" disabled={pending}>
          {pending ? 'ಲಾಗಿನ್ ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…' : 'ಲಾಗಿನ್'}
        </button>
      </form>
    </main>
  );
}
