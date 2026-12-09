/**
 * V90 · 切模取消不落会话锁（审计 §3.1/§五.1 P0 修复）回归锁。
 *
 * 根因：`Game.toggleCarModel()` 调 `cancelExternalShellLoad('user')`，`highDetail.ts` 的
 * `lastCancelReason` 是模块级会话状态；`loadExternalShell()` 开头
 * `if (!forcedOn && (!isHighDetailEnabled() || isShellLoadCancelled())) return null` ⇒
 * 切一次模后任何新适配器的 `loadExternalShell` 都直接返回 null，高精壳本会话永久不再
 * 加载（只能刷新页面恢复）。
 *
 * V90 修法：`cancelExternalShellLoad(reason, persist = true)` —— `persist=false` 只通知
 * 订阅者（abort 在途 AbortController），不写 `lastCancelReason`（切模取消 = 中止在途
 * 请求，不是用户停止下载）；菜单「停止下载」仍用 `persist=true`（落会话偏好）。
 *
 * 断言（与审计 §3.1 最小修补口径一致）：
 *   · `persist=false` 后 `isShellLoadCancelled()` 仍 false（新适配器仍可加载高精壳）；
 *   · `persist=true` 后为 true（锁 highDetail 行为，菜单「停止下载」语义不变）。
 */
import { describe, expect, it } from 'vitest';
import {
  cancelExternalShellLoad,
  isShellLoadCancelled,
  onShellCancel,
  shellCancelReason,
  type ShellCancelReason
} from '../src/config/highDetail';

describe('V90 · 切模取消不落会话锁（persist 语义）', () => {
  it('persist=false 只 abort 在途、不写 lastCancelReason（切模后新适配器仍可加载高精壳）', () => {
    // vitest 每测试文件独立模块注册表 ⇒ 本文件首测 lastCancelReason=null（会话未取消）
    expect(isShellLoadCancelled()).toBe(false);
    expect(shellCancelReason()).toBeNull();
    // 切模取消：persist=false（abort 在途 AbortController，不落会话取消偏好）
    cancelExternalShellLoad('user', false);
    expect(isShellLoadCancelled()).toBe(false); // 会话锁未落（新适配器仍可加载高精壳）
    expect(shellCancelReason()).toBeNull();
    // 订阅者仍被通知（abort 在途请求语义保留），且收到 persist=false（V91 · CancelListener 收 persist）
    let heard: ShellCancelReason | null = null;
    let heardPersist: boolean | null = null;
    const un = onShellCancel((r, p) => {
      heard = r;
      heardPersist = p;
    });
    cancelExternalShellLoad('user', false);
    expect(heard).toBe('user');
    expect(heardPersist).toBe(false);
    un();
  });

  it('persist=true 落会话取消锁（菜单「停止下载」语义不变）', () => {
    // 上一测试 persist=false 未写 lastCancelReason ⇒ 仍 null（确定性）
    expect(isShellLoadCancelled()).toBe(false);
    cancelExternalShellLoad('user'); // persist=true（默认）：用户真实取消偏好
    expect(isShellLoadCancelled()).toBe(true);
    expect(shellCancelReason()).toBe('user');
  });

  // V91 · T3 分流锁（审计 §3.3 P1）：CancelListener 收 (reason,persist)，persist=true 订阅者
  // 收到 true（HUD 才显示「已停止下载」）；persist=false 收到 false（切模中止，HUD 静默）。
  it('订阅者收到 persist（persist=true → true，persist=false → false）', () => {
    let heard: boolean | null = null;
    const un = onShellCancel((_r, p) => {
      heard = p;
    });
    cancelExternalShellLoad('user', true); // 菜单「停止下载」
    expect(heard).toBe(true);
    un();
  });
});
