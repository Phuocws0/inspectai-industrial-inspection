import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { CheckCircle2, Cpu, Lock, Server, ShieldCheck } from 'lucide-react-native';
import { Alert, Badge, Button, Card, CardContent, CardHeader, CardTitle, Input, Separator } from './ui';
import { useSession } from '../store/SessionContext';
import { useTheme } from '../theme/ThemeProvider';
import { RADIUS, TYPOGRAPHY } from '../theme/tokens';
import { useI18n } from '../i18n/I18nProvider';
import { workspaceRequest } from '../services/workspaceApi';

export function SessionGate({ children }: { children: React.ReactNode }) {
  const session = useSession()!;
  const { colors } = useTheme();
  const { lang } = useI18n();
  const { width } = useWindowDimensions();
  const vi = lang === 'vi';
  const isDesktop = width >= 940;

  const [backend, setBackend] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [setup, setSetup] = useState(false);
  const [showServer, setShowServer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (session.loading) {
    return (
      <View style={[styles.loadingWrap, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (session.user) return <>{children}</>;

  const base = backend || session.base;

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await session.login(
        base,
        email.trim(),
        password,
        setup ? { name: name.trim(), setupKey: setupKey.trim() } : undefined
      );
      setPassword('');
      setSetupKey('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  const checkSetup = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await workspaceRequest<{ initialized: boolean; service: string }>(base, '/auth/status');
      if (result.service !== 'inspectai-workspace') {
        throw new Error(
          vi
            ? 'Địa chỉ này không phải backend InspectAI FastAPI. Kiểm tra cổng API (ví dụ http://127.0.0.1:8001).'
            : 'Use the FastAPI workspace backend (check the configured API port, e.g. http://127.0.0.1:8001).'
        );
      }
      setSetup(!result.initialized);
      if (result.initialized) {
        setError(
          vi
            ? 'Hệ thống đã có tài khoản quản lý. Đăng nhập bằng tài khoản được cấp.'
            : 'Workspace is initialized. Sign in with your assigned account.'
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Backend unavailable');
    } finally {
      setBusy(false);
    }
  };

  const capabilities = vi
    ? [
        {
          icon: Cpu,
          title: 'Kiểm định quang học & đối chiếu mẫu chuẩn',
          desc: 'Hỗ trợ phát hiện lỗi bề mặt, kiểm tra lắp ráp và khoanh vùng chi tiết bất thường theo từng dòng sản phẩm.',
        },
        {
          icon: CheckCircle2,
          title: 'Thẩm định QC độc lập & chữ ký xác nhận',
          desc: 'Mọi phát hiện đều qua bước rà soát của kiểm định viên, tự động khóa biên bản sau khi ký và xuất báo cáo PDF.',
        },
        {
          icon: Server,
          title: 'Kết nối xuyên suốt Quản lý & Hiện trường',
          desc: 'Phân quyền theo nhà máy, hỗ trợ lưu tạm khi mất sóng tại xưởng và theo dõi khép kín quy trình sửa chữa.',
        },
      ]
    : [
        {
          icon: Cpu,
          title: 'Trained YOLO11 WBF3 & PatchCore Vision',
          desc: 'Multi-model steel surface fusion, assembly rule checks, and fixed-line heatmap anomaly localization.',
        },
        {
          icon: CheckCircle2,
          title: 'Independent QC Sign-Off & Audit Traceability',
          desc: 'Every AI finding requires human verification, cryptographic record locking, and signed PDF reporting.',
        },
        {
          icon: Server,
          title: 'Unified Web & Shop-Floor Mobile Workspace',
          desc: 'Site-scoped permissions, offline inspection queue, and closed-loop repair & reinspection workflows.',
        },
      ];

  return (
    <View style={[styles.root, { backgroundColor: colors.background, flexDirection: isDesktop ? 'row' : 'column' }]}>
      {isDesktop ? (
        <View style={styles.brandPane}>
          <View style={styles.brandPaneInner}>
            <View style={styles.brandTopRow}>
              <View style={styles.brandIconBox}>
                <ShieldCheck size={22} strokeWidth={2.2} color="#FFFFFF" />
              </View>
              <View>
                <Text style={styles.brandTitle}>InspectAI</Text>
                <Text style={styles.brandVersion}>
                  {vi ? 'Hệ thống Quản lý Chất lượng & Kiểm định Quang học' : 'Enterprise Quality & Optical Inspection'}
                </Text>
              </View>
            </View>

            <View style={styles.heroBlock}>
              <Text style={styles.heroHeading}>
                {vi
                  ? 'Hệ thống kiểm định chất lượng công nghiệp & quản lý NCR tập trung'
                  : 'Industrial Visual Quality Control & Closed-Loop Compliance'}
              </Text>
              <Text style={styles.heroSubtitle}>
                {vi
                  ? 'Một không gian làm việc thống nhất giữa trung tâm điều hành QA trên Web và kỹ thuật viên hiện trường trên thiết bị di động.'
                  : 'One shared FastAPI + PostgreSQL workspace connecting plant QA management on web with shop-floor inspectors on mobile.'}
              </Text>
            </View>

            <View style={styles.capList}>
              {capabilities.map((item) => {
                const Icon = item.icon;
                return (
                  <View key={item.title} style={styles.capItem}>
                    <View style={styles.capIconWrap}>
                      <Icon size={16} color="#93C5FD" />
                    </View>
                    <View style={styles.capTextCol}>
                      <Text style={styles.capTitle}>{item.title}</Text>
                      <Text style={styles.capDesc}>{item.desc}</Text>
                    </View>
                  </View>
                );
              })}
            </View>

            <View style={styles.brandFooter}>
              <Lock size={13} color="#94A3B8" />
              <Text style={styles.brandFooterText}>
                {vi
                  ? 'Phiên làm việc được xác thực theo vai trò và phạm vi nhà máy.'
                  : 'Role-scoped authentication · Site-isolated inspection records'}
              </Text>
            </View>
          </View>
        </View>
      ) : null}

      <ScrollView
        style={styles.formScroll}
        contentContainerStyle={styles.formScrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.formContainer}>
          {!isDesktop ? (
            <View style={styles.mobileBrandHeader}>
              <View style={[styles.mobileBrandMark, { backgroundColor: colors.primary }]}>
                <ShieldCheck size={19} strokeWidth={2.2} color={colors.primaryForeground} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[TYPOGRAPHY.h2, { color: colors.foreground }]}>InspectAI</Text>
                <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground }]}>
                  {vi ? 'Không gian kiểm định chung cho web và điện thoại' : 'One inspection workspace for web and mobile'}
                </Text>
              </View>
            </View>
          ) : null}

          <Card>
            <CardHeader bordered>
              <View style={styles.cardHeaderTop}>
                <CardTitle>
                  {setup
                    ? vi
                      ? 'Khởi tạo tài khoản quản lý'
                      : 'Create initial manager'
                    : vi
                      ? 'Đăng nhập hệ thống'
                      : 'Sign in to workspace'}
                </CardTitle>
                <Badge variant={setup ? 'warning' : 'info'} size="sm">
                  {setup ? (vi ? 'Khởi tạo' : 'Initial setup') : (vi ? 'Doanh nghiệp' : 'Workspace')}
                </Badge>
              </View>
              <Text style={[TYPOGRAPHY.caption, { color: colors.mutedForeground, marginTop: 4 }]}>
                {setup
                  ? vi
                    ? 'Nhập mã khởi tạo từ máy chủ backend để tạo quản trị viên đầu tiên.'
                    : 'Provide the local server setup key to provision the first administrator.'
                  : vi
                    ? 'Sử dụng tài khoản nhân sự QC / QA đã được cấp quyền.'
                    : 'Enter your assigned QC inspector, QA lead, or plant manager credentials.'}
              </Text>
            </CardHeader>

            <CardContent style={styles.cardBody}>
              {setup ? (
                <>
                  <Input
                    testID="setup-name"
                    label={vi ? 'Họ tên quản trị viên' : 'Full name'}
                    placeholder="Minh Nguyen"
                    value={name}
                    onChangeText={setName}
                  />
                  <Input
                    testID="setup-key"
                    label={vi ? 'Mã khởi tạo do quản trị backend cấp' : 'Backend setup key'}
                    placeholder="Paste backend/data/workspace.setup-key"
                    secureTextEntry
                    value={setupKey}
                    onChangeText={setSetupKey}
                  />
                </>
              ) : null}

              <Input
                testID="login-email"
                label="Email"
                placeholder="name@plant.example"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                disabled={busy}
              />

              <Input
                testID="login-password"
                label={vi ? 'Mật khẩu' : 'Password'}
                placeholder={vi ? 'Tối thiểu 10 ký tự' : 'Minimum 10 characters'}
                secureTextEntry
                value={password}
                onChangeText={setPassword}
                autoCapitalize="none"
                disabled={busy}
                onSubmitEditing={() => void submit()}
              />

      {showServer ? (
                <View
                  style={[
                    styles.serverBox,
                    { backgroundColor: colors.canvasSubtle, borderColor: colors.border },
                  ]}
                >
                  <Input
                    testID="login-backend"
                    label={vi ? 'Máy chủ FastAPI (Backend URL)' : 'Workspace Server URL'}
                    value={base}
                    onChangeText={setBackend}
                    autoCapitalize="none"
                    keyboardType="url"
                    disabled={busy}
                    helperText={
                      vi
                        ? 'Dành cho môi trường tự host hoặc điện thoại kết nối qua IP LAN.'
                        : 'For self-hosted deployments or mobile devices connecting over LAN.'
                    }
                  />
                </View>
              ) : null}

              {error ? (
                <Alert
                  variant="warning"
                  title={vi ? 'Thông báo kết nối' : 'Workspace notice'}
                  description={error}
                />
              ) : null}

              <Button
                testID="login-submit"
                size="lg"
                fullWidth
                loading={busy}
                disabled={
                  !email.trim() ||
                  password.length < 10 ||
                  (setup && (!name.trim() || !setupKey))
                }
                onPress={submit}
              >
                {setup
                  ? vi
                    ? 'Tạo không gian làm việc'
                    : 'Create workspace'
                  : vi
                    ? 'Đăng nhập'
                    : 'Sign in'}
              </Button>

              <Separator />

              <View style={styles.utilityRow}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onPress={
                    setup
                      ? () => {
                          setSetup(false);
                          setError('');
                        }
                      : checkSetup
                  }
                >
                  {setup
                    ? vi
                      ? 'Quay lại đăng nhập'
                      : 'Back to sign in'
                    : vi
                      ? 'Thiết lập lần đầu / Kiểm tra kết nối'
                      : 'First-time setup / Check backend'}
                </Button>

                <Button
                  testID="toggle-server-config"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onPress={() => setShowServer((prev) => !prev)}
                >
                  {showServer
                    ? vi
                      ? 'Ẩn máy chủ'
                      : 'Hide server'
                    : vi
                      ? 'Đổi máy chủ'
                      : 'Server settings'}
                </Button>
              </View>
            </CardContent>
          </Card>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
    width: '100%',
  },
  loadingWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  brandPane: {
    width: 460,
    backgroundColor: '#0F172A',
    borderRightWidth: 1,
    borderRightColor: '#1E293B',
    paddingHorizontal: 40,
    paddingVertical: 44,
    justifyContent: 'center',
  },
  brandPaneInner: {
    maxWidth: 380,
    gap: 32,
    flex: 1,
    justifyContent: 'space-between',
  },
  brandTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  brandIconBox: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.lg,
    backgroundColor: '#1E40AF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    color: '#F8FAFC',
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  brandVersion: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 1,
  },
  heroBlock: {
    gap: 12,
  },
  heroHeading: {
    color: '#F8FAFC',
    fontSize: 24,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  heroSubtitle: {
    color: '#94A3B8',
    fontSize: 13.5,
    lineHeight: 20,
  },
  capList: {
    gap: 18,
  },
  capItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  capIconWrap: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    backgroundColor: 'rgba(30, 64, 175, 0.28)',
    borderWidth: 1,
    borderColor: 'rgba(147, 197, 253, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  capTextCol: {
    flex: 1,
    gap: 2,
  },
  capTitle: {
    color: '#E2E8F0',
    fontSize: 13.5,
    fontWeight: '600',
  },
  capDesc: {
    color: '#94A3B8',
    fontSize: 12.5,
    lineHeight: 18,
  },
  brandFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: '#1E293B',
  },
  brandFooterText: {
    color: '#94A3B8',
    fontSize: 12,
  },
  formScroll: {
    flex: 1,
  },
  formScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 28,
  },
  formContainer: {
    width: '100%',
    maxWidth: 450,
    gap: 18,
  },
  mobileBrandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 4,
  },
  mobileBrandMark: {
    width: 38,
    height: 38,
    borderRadius: RADIUS.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardHeaderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  cardBody: {
    paddingTop: 16,
    gap: 14,
  },
  serverBox: {
    padding: 12,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  utilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 4,
  },
});
