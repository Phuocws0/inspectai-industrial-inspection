import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Alert } from './ui';
import { useSession } from '../store/SessionContext';
import { useTheme } from '../theme/ThemeProvider';
import { useI18n } from '../i18n/I18nProvider';
import { workspaceRequest } from '../services/workspaceApi';

export function SessionGate({ children }: { children: React.ReactNode }) {
  const session = useSession()!;
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const [backend, setBackend] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [setup, setSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (session.loading) return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator /></View>;
  if (session.user) return <>{children}</>;
  const base = backend || session.base;
  const submit = async () => {
    setBusy(true); setError('');
    try { await session.login(base, email.trim(), password, setup ? { name: name.trim(), setupKey: setupKey.trim() } : undefined); setPassword(''); setSetupKey(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not sign in'); }
    finally { setBusy(false); }
  };
  const checkSetup = async () => {
    setBusy(true); setError('');
    try {
      const result = await workspaceRequest<{ initialized: boolean; service: string }>(base, '/auth/status');
      if (result.service !== 'inspectai-workspace') throw new Error(vi ? 'Địa chỉ này không phải backend InspectAI FastAPI. Kiểm tra cổng API (ví dụ http://127.0.0.1:8001).' : 'Use the FastAPI workspace backend (check the configured API port, e.g. http://127.0.0.1:8001).');
      setSetup(!result.initialized);
      if (result.initialized) setError(vi ? 'Hệ thống đã có tài khoản quản lý. Đăng nhập bằng tài khoản được cấp.' : 'Workspace is initialized. Sign in with your assigned account.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Backend unavailable'); }
    finally { setBusy(false); }
  };
  return <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }} keyboardShouldPersistTaps="handled">
    <View style={{ width: '100%', maxWidth: 460, gap: 20 }}>
      <Text style={{ fontSize: 30, fontWeight: '700', color: colors.foreground }}>InspectAI</Text>
      <Text style={{ color: colors.mutedForeground }}>{vi ? 'Không gian kiểm định chung cho web và điện thoại' : 'One inspection workspace for web and mobile'}</Text>
      <Card><CardHeader><CardTitle>{setup ? (vi ? 'Khởi tạo tài khoản quản lý' : 'Create initial manager') : (vi ? 'Đăng nhập' : 'Sign in')}</CardTitle></CardHeader><CardContent style={{ gap: 14 }}>
        <Input testID="login-backend" label={vi ? 'Địa chỉ backend' : 'Backend URL'} value={base} onChangeText={setBackend} autoCapitalize="none" keyboardType="url" disabled={busy} />
        {setup && <><Input testID="setup-name" label={vi ? 'Họ tên' : 'Full name'} value={name} onChangeText={setName} /><Input testID="setup-key" label={vi ? 'Mã khởi tạo do quản trị backend cấp' : 'Backend setup key'} secureTextEntry value={setupKey} onChangeText={setSetupKey} /></>}
        <Input testID="login-email" label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" disabled={busy} />
        <Input testID="login-password" label={vi ? 'Mật khẩu' : 'Password'} secureTextEntry value={password} onChangeText={setPassword} autoCapitalize="none" disabled={busy} onSubmitEditing={() => void submit()} />
        {error ? <Alert variant="warning" title={vi ? 'Thông báo' : 'Notice'} description={error} /> : null}
        <Button testID="login-submit" loading={busy} disabled={!email.trim() || password.length < 10 || (setup && (!name.trim() || !setupKey))} onPress={submit}>{setup ? (vi ? 'Tạo không gian làm việc' : 'Create workspace') : (vi ? 'Đăng nhập' : 'Sign in')}</Button>
        <Button variant="ghost" disabled={busy} onPress={setup ? () => { setSetup(false); setError(''); } : checkSetup}>{setup ? (vi ? 'Quay lại đăng nhập' : 'Back to sign in') : (vi ? 'Thiết lập lần đầu / Kiểm tra backend' : 'First-time setup / Check backend')}</Button>
      </CardContent></Card>
      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{vi ? 'Trên điện thoại, dùng địa chỉ LAN của máy chạy backend.' : 'On a phone, use the LAN address of the backend computer.'}</Text>
    </View>
  </ScrollView>;
}
