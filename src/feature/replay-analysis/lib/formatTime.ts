/**
 * 秒を m:ss.s 形式にする。
 * 先に 0.1 秒単位へ丸めてから分・秒に分解する
 * （59.97 秒が "0:60.0" にならず "1:00.0" になる）。
 */
export const formatTime = (seconds: number): string => {
  const totalTenths = Math.max(0, Math.round(seconds * 10));
  const minutes = Math.floor(totalTenths / 600);
  const restTenths = totalTenths - minutes * 600;
  const wholeSeconds = Math.floor(restTenths / 10);
  const tenths = restTenths - wholeSeconds * 10;
  return `${minutes}:${String(wholeSeconds).padStart(2, "0")}.${tenths}`;
};
