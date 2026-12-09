import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { getFile } from './api/client';

/**
 * Fetches an export and hands it to the phone's share sheet (save to Files, AirDrop, email it
 * to yourself). In a browser it downloads, as the website does.
 */
export async function shareExport(path: '/export' | '/export/backup', params: Record<string, string | undefined> = {}): Promise<void> {
  const { name, type, text } = await getFile(path, params);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  // The cache folder: the phone may clear it later, which is fine once it has been shared.
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(text);
  if (!(await Sharing.isAvailableAsync())) throw new Error('This phone cannot share files.');
  await Sharing.shareAsync(file.uri, { mimeType: type.split(';')[0], dialogTitle: name });
}
