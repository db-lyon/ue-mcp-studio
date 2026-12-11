/**
 * Save an exported chat on the phone (#22): into a folder the owner picks
 * through Android's folder picker, or handed to another app with the share
 * sheet. Returns the folder's name once saved, or null when the picker was
 * dismissed.
 */
import { Share } from "react-native";
import { Directory } from "expo-file-system";

export async function saveToFolder(fileName: string, mimeType: string, text: string): Promise<string | null> {
  let dir: Directory;
  try {
    dir = await Directory.pickDirectoryAsync();
  } catch {
    return null;
  }
  const file = dir.createFile(fileName, mimeType);
  file.write(text);
  return dir.name || "the folder";
}

export async function shareText(fileName: string, text: string): Promise<void> {
  await Share.share({ title: fileName, message: text });
}
