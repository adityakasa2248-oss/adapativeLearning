import { useState } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { StudentWorkspace } from './components/StudentWorkspace';
import { TeacherWorkspace } from './components/TeacherWorkspace';
import { api, setAuthToken } from './lib/api';
import type { SafeUser } from './shared/types';

export default function App() {
  const [user, setUser] = useState<SafeUser | null>(null);

  function handleAuthenticated(authenticatedUser: SafeUser, token: string) {
    setAuthToken(token);
    setUser(authenticatedUser);
  }

  async function handleSignOut() {
    try {
      await api.logout();
    } catch {
      // session already cleared or unreachable
    }
    setAuthToken(null);
    setUser(null);
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  if (user.role === 'teacher') {
    return <TeacherWorkspace user={user} onSignOut={handleSignOut} />;
  }

  return <StudentWorkspace user={user} onSignOut={handleSignOut} />;
}
