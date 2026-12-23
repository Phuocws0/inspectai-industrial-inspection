import React, { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Button, Dialog, Input } from '../ui';
import { useTheme } from '../../theme/ThemeProvider';
import { useI18n } from '../../i18n/I18nProvider';

export function AssetScanner({ onCode }: { onCode: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [permission, requestPermission] = useCameraPermissions();
  const { colors } = useTheme();
  const { lang } = useI18n();
  const vi = lang === 'vi';
  const accept = (value: string) => {
    const prefix = 'inspectai://asset/';
    const raw = value.startsWith(prefix) ? value.slice(prefix.length) : value;
    onCode(raw.trim().toUpperCase()); setOpen(false);
  };
  return <><Button variant="outline" onPress={() => setOpen(true)}>{vi ? 'Quét QR / nhập mã thiết bị' : 'Scan QR / enter asset code'}</Button>
    <Dialog open={open} onOpenChange={setOpen} title={vi ? 'Tìm thiết bị' : 'Find equipment'}>
      <View style={{ gap: 12 }}>
        <Input label={vi ? 'Mã thiết bị hoặc nội dung QR' : 'Equipment code or QR payload'} value={code} onChangeText={setCode} autoCapitalize="characters" />
        <Button disabled={!code.trim()} onPress={() => accept(code)}>{vi ? 'Tìm' : 'Find'}</Button>
        {Platform.OS !== 'web' && (permission?.granted
          ? <CameraView style={{ height: 280 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(event) => accept(event.data)} />
          : <Button onPress={requestPermission}>{vi ? 'Cho phép camera để quét QR' : 'Allow camera to scan QR'}</Button>)}
        {Platform.OS === 'web' && <Text style={{ color: colors.mutedForeground }}>{vi ? 'Dùng camera trong app điện thoại để quét tem QR, hoặc nhập mã thiết bị tại đây.' : 'Scan the QR tag in the mobile app, or enter its equipment code here.'}</Text>}
      </View>
    </Dialog>
  </>;
}
