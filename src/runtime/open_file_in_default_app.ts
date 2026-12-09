import { fileDelivery, type VerifiedFile } from "./file_delivery";
import { FILE_OPEN_STRINGS as S } from "./file_open_strings";

export async function openFileInDefaultApp(
  file: VerifiedFile,
): Promise<string> {
  try {
    await fileDelivery.open(file);
    return S.opened;
  } catch (error) {
    // Both responses follow a successful native recheck of the selected file.
    if (
      error === "此文件请先定位到文件夹，再选择打开方式" ||
      error === "打开未完成，请先定位到文件夹"
    )
      return error;
    throw error;
  }
}
