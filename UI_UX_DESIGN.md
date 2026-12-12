# CrowdGuard AI: UI/UX Design

## 1. Principles
1. **One glance:** token number, wait and counter are the largest things on screen.
2. **Three taps:** scan, choose service, get token.
3. **Explain it:** every recommendation shows its reason.
4. **Staff stay in control:** recommendations can always be overridden.
5. **Works for everyone:** large targets, plain words, no colour-only meaning.

## 2. Visual style
Clean, calm, civic. Light theme for apps; dark theme for the TV display.

### Colours
| Token | Hex | Use |
|---|---|---|
| primary | #1D4ED8 | Buttons, links, active state |
| primary-soft | #DBEAFE | Selected cards |
| background | #F8FAFC | Page |
| surface | #FFFFFF | Cards |
| border | #E2E8F0 | Dividers |
| text | #0F172A | Main text |
| text-muted | #475569 | Secondary text |
| success | #15803D | Open, low crowd |
| warning | #B45309 | Paused, medium crowd |
| danger | #B91C1C | Closed, high crowd, long wait |
| display-bg | #0B1220 | TV display |

### Typography
Font: **Inter**, fallback system-ui. Use tabular numbers for tokens and times.

| Style | Size / weight |
|---|---|
| Token hero | 64px / 800 (TV: 120px) |
| H1 | 28px / 700 |
| H2 | 20px / 600 |
| Body | 16px / 400 |
| Caption | 13px / 400 |

### Spacing and shape
4px base: 4, 8, 12, 16, 24, 32, 48. Radius 12px for cards, 8px for inputs and buttons. One soft shadow for cards. Icons: Lucide.

## 3. Components
| Component | Rules |
|---|---|
| Primary button | 48px high, full width on mobile, shows spinner when busy |
| Secondary button | Outlined |
| Destructive button | Red outline, asks to confirm |
| Service card | Icon, name, approx. wait; whole card tappable |
| Token card | Token hero, status chip, counter, position, wait |
| Status chip | Icon + text: Waiting, Your turn, Serving, Completed, Missed |
| Counter card | Name, status, services, current token, queue length, wait |
| Recommendation banner | Counter, reason, Accept / Change |
| Stat tile | Label, big value, change since last hour |
| Crowd badge | Low / Medium / High with icon |
| Toast | Bottom on mobile, top-right on desktop, 4 seconds |

## 4. Layout and breakpoints
| Screen | Layout |
|---|---|
| Mobile (<640px) | Single column, sticky bottom action |
| Tablet (640–1023px) | Two-column cards |
| Desktop (1024px+) | Left sidebar 240px, 12-column grid |
| TV (1920×1080) | No scrolling, readable from 5 metres |

## 5. States
| State | Behaviour |
|---|---|
| Loading | Skeleton cards |
| Empty | "No one is waiting" with next action |
| Offline | Banner "Reconnecting…", keep last data with time shown |
| Error | Plain message and Retry |
| No eligible counter | "This service is unavailable right now. Please ask at the help desk." |

## 6. Accessibility
- Text contrast at least 4.5:1.
- Touch targets at least 44×44px.
- Visible focus ring; operator console usable by keyboard.
- Announce "your turn" with text, sound and vibration where supported.
- English first; keep strings in one file so Hindi and Marathi can be added.

## 7. Motion
150–200ms transitions. Pulse only the "Your turn" state. Respect reduced-motion settings.

## 8. Writing style
Say "About 12 min", not "ETA 00:12:00". Say "Go to Counter 3". Never promise an exact time.
