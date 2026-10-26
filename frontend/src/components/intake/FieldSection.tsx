// 表單分區容器（同頁不跳頁）。沿用既有 .card 樣式。
// id 用穩定英文（非含空白/CJK 的標題），避免破壞 aria-labelledby 的 ID 參照。
import type { ReactNode } from 'react';

export default function FieldSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  const headingId = `sec-${id}`;
  return (
    <section className="card intake-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      <div className="intake-fields">{children}</div>
    </section>
  );
}
