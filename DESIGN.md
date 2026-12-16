---
name: Solar Ops Workbench — Atmospheric Glass Dual Theme
version: 1.0.5
colors:
  light:
    canvas: "#EDF3F5"
    surface: "rgba(255, 255, 255, 0.72)"
    surface-elevated: "rgba(255, 255, 255, 0.88)"
    primary: "#0D9488"
    on-surface: "#0F172A"
    on-surface-muted: "#64748B"
    border: "rgba(255, 255, 255, 0.88)"
  dark:
    canvas: "#07131C"
    surface: "rgba(16, 30, 46, 0.64)"
    surface-elevated: "rgba(13, 25, 39, 0.88)"
    primary: "#2DD4BF"
    on-surface: "#F8FAFC"
    on-surface-muted: "#94A3B8"
    border: "rgba(255, 255, 255, 0.14)"
  semantic:
    normal: "#10B981"
    standby: "#0EA5E9"
    warning: "#F59E0B"
    offline: "#F43F5E"
typography:
  fontFamily: "Inter, -apple-system, PingFang SC, Microsoft YaHei UI, sans-serif"
  numericVariant: "tabular-nums"
rounded:
  card: "16px"
  panel: "20px"
  pill: "999px"
motion:
  easing: "cubic-bezier(0.22, 1, 0.36, 1)"
  duration: "180ms"
---

# Solar Ops Workbench Design System

Built on Google's **Atmospheric Glass** refraction stack and **gemini-frontend-design** clarity principles:

- **Level 1 (Base)**: Soft multi-orb atmospheric light field (`blur(88px)`) over `#EDF3F5` (晨光玻璃) or `#07131C` (深海夜航).
- **Level 2 (Standard Glass Cards)**: `backdrop-filter: blur(22px–24px)` with `1px` specular refraction border and top-left inner highlight shine.
- **Level 3 (Elevated Drawers & Modals)**: `backdrop-filter: blur(36px–40px)` for crisp figure-ground separation.
- **Four-State Semantic Clarity**: Distinct low-opacity translucent fills paired with high-contrast text for 正常运行 (Emerald), 待机 (Sky), 告警 (Amber), and 离线 (Rose).
- **Motion Restraint**: Brisk `180ms–220ms` ease-out transitions honoring `prefers-reduced-motion`.
