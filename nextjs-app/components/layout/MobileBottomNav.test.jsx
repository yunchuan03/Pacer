import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import MobileBottomNav from './MobileBottomNav';

const mockUsePathname = vi.fn();
const mockUseSearchParams = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
  useSearchParams: () => mockUseSearchParams(),
}));

describe('MobileBottomNav', () => {
  it('renders 4 primary mobile tabs and highlights the active route', () => {
    mockUsePathname.mockReturnValue('/schedule');
    mockUseSearchParams.mockReturnValue(new URLSearchParams());

    render(<MobileBottomNav />);

    expect(screen.getByRole('navigation', { name: '移动端底部导航' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '工作台' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: '灵感速记' })).toHaveAttribute('href', '/create?mode=triage');
    expect(screen.getByRole('link', { name: '今日日程' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '设置' })).toHaveAttribute('href', '/settings');
  });

  it('marks 灵感速记 active on /create routes', () => {
    mockUsePathname.mockReturnValue('/create');
    mockUseSearchParams.mockReturnValue(new URLSearchParams('mode=triage'));

    render(<MobileBottomNav />);

    expect(screen.getByRole('link', { name: '灵感速记' })).toHaveAttribute('aria-current', 'page');
  });
});
