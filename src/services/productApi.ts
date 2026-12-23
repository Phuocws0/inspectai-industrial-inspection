import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { authenticatedFetch, normalizeBackend } from './workspaceApi';

export async function downloadProductFile(base: string, path: string, filename: string, mimeType: string) {
  const response = await authenticatedFetch(`${normalizeBackend(base)}/api/v1${path}`);
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status})`);
  const blob = await response.blob();
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const basename = filename.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const dir = FileSystem.cacheDirectory;
  if (!dir || !(await Sharing.isAvailableAsync())) throw new Error('File sharing is unavailable on this device.');
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result.split(',')[1]) : reject(new Error('Invalid download'));
    reader.readAsDataURL(blob);
  });
  const uri = dir + basename;
  await FileSystem.writeAsStringAsync(uri, data, { encoding: FileSystem.EncodingType.Base64 });
  await Sharing.shareAsync(uri, { mimeType });
}
