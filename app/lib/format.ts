export const fmt = (s: number) =>
  `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, "0")}`;
export const bytes = (n: number) =>
  n > 1024 ** 3
    ? `${(n / 1024 ** 3).toFixed(1)} GB`
    : `${(n / 1024 ** 2).toFixed(1)} MB`;
export const compact = (n: number) =>
  n >= 1e8
    ? `${+(n / 1e8).toFixed(n < 1e9 ? 1 : 0)}억`
    : n >= 1e4
      ? `${+(n / 1e4).toFixed(n < 1e5 ? 1 : 0)}만`
      : n.toLocaleString("ko-KR");
/** `ts` is in seconds since the epoch; `now` in milliseconds (injectable for tests). */
export const ago = (ts: number, now = Date.now()) => {
  const d = (now / 1000 - ts) / 86400;
  return d >= 365
    ? `${Math.floor(d / 365)}년 전`
    : d >= 30
      ? `${Math.floor(d / 30)}개월 전`
      : d >= 7
        ? `${Math.floor(d / 7)}주 전`
        : d >= 1
          ? `${Math.floor(d)}일 전`
          : "오늘";
};
