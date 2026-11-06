// T3（SPEC §8 圖標系統）：單一 icon map 完整性＋可及性守衛。
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Icon, { ICON_NAMES } from '../components/Icon';

describe('T3 圖標系統', () => {
  it('每個圖標名稱都渲染出非空 svg（單一 map、無缺圖）', () => {
    for (const name of ICON_NAMES) {
      const { container, unmount } = render(<Icon name={name} />);
      const svg = container.querySelector('svg');
      expect(svg, `icon ${name} 應渲染 svg`).toBeTruthy();
      expect(svg!.querySelectorAll('path').length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('圖標為裝飾性（aria-hidden）——語意由磚/連結的文字 label 承載', () => {
    const { container } = render(<Icon name="home" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('未知名稱安全後備到 dot（缺圖標不阻斷）', () => {
    // @ts-expect-error 故意傳入非法名稱，驗證後備不丟錯
    const { container } = render(<Icon name="___nope___" />);
    expect(container.querySelector('svg')).toBeTruthy();
  });

  it('icon map 具合理規模（涵蓋各照護功能）', () => {
    expect(ICON_NAMES.length).toBeGreaterThanOrEqual(25);
  });
});
