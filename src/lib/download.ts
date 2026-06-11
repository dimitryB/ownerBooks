export const downloadBlob = (filename: string, blob: Blob) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
};

export const downloadText = (filename: string, text: string, type: string) => {
  downloadBlob(filename, new Blob([text], { type }));
};

export const downloadJson = (filename: string, value: unknown) => {
  downloadText(
    filename,
    `${JSON.stringify(value, null, 2)}\n`,
    'application/json',
  );
};
