# Lens: Frontend Architecture, Component Reusability & A11y

When an implementation plan touches user interfaces, client-side code, or UI components (React, Next.js, Vue, Nuxt, Svelte, Angular, Blade/HTML), evaluate it through this specialized lens.

Planning mistakes on the frontend frequently cause **duplicate components**, **inaccessible interfaces (violating WCAG)**, **scattered global state**, and **poor Core Web Vitals (CWV)**.

---

## 1. Component Reusability & Design System Verification

The number one waste in frontend engineering is creating a bespoke component when an existing UI primitive already exists in the project.

### Investigative Checklist:
- **Existing Component Audit**: Does the project already have a component library (e.g., Shadcn UI, Tailwind UI, Material UI, Chakra, Radix, custom `components/ui/`)?
  - If the plan proposes `Create CustomModal.tsx`, check if `Modal`, `Dialog`, or `Sheet` already exists in `components/`.
  - If the plan proposes building a custom dropdown, check if `Select`, `DropdownMenu`, or `Combobox` is already installed.
- **Composition over Duplication**: Does the plan compose existing primitives or duplicate CSS and markup?
- **Prop Surface Area**: Is the proposed component flexible via `children`, composition slots, or compound components (e.g. `<Card><Card.Header /><Card.Body /></Card>`), or does it take 25 individual string/boolean props?

### Typical Finding:
> *The plan proposes creating a new `ConfirmDeleteModal.tsx` from scratch with raw HTML/CSS. Evidence: `src/components/ui/dialog.tsx` and `AlertDialog.tsx` already exist in the repository. Remediation: Compose `AlertDialog` with a delete confirmation message instead of building a new modal component.*

---

## 2. Accessibility (a11y) & WCAG 2.1 AA Compliance

Accessibility cannot be "bolted on" after implementation; it must be designed into the plan's DOM structure and interaction flow.

### Investigative Checklist:
1. **Semantic HTML First**:
   - Are clickable actions represented as `<button>` elements, or did the plan specify `div onClick`?
   - Are navigation links real `<a href="...">` elements, or scripted route navigators that break middle-click / open-in-new-tab?
   - Are form controls paired with explicit `<label htmlFor="...">`?
2. **Keyboard Navigation & Focus Management**:
   - **Modals / Drawers**: Does the plan specify **focus trapping** while open, closing on `Escape`, and returning focus to the trigger button upon close?
   - **Dropdowns / Menus**: Can the user navigate items using `ArrowDown`/`ArrowUp` and select with `Enter` or `Space`?
   - **Skip Links & Tab Order**: Does the plan introduce elements with positive `tabIndex` (anti-pattern) or disrupt natural reading order?
3. **ARIA States & Attributes**:
   - Expandable accordions / collapsibles: Must specify `aria-expanded="true|false"` and `aria-controls="content-id"`.
   - Form validation errors: Are inputs linked to error messages via `aria-describedby="error-id"` and flagged with `aria-invalid="true"`?
   - Dynamic / Asynchronous alerts: Are live notifications (toasts, save confirmations) wrapped in `role="status"` or `aria-live="polite"`?
4. **Touch Targets & Contrast**:
   - Are interactive touch targets planned with minimum dimensions (44×44px or 48×48px on mobile)?
   - Are color cues accompanied by text or icons (not color alone)?

### Typical Finding:
> *The plan introduces a custom slide-over drawer with `div` triggers and no keyboard handling. Remediation: Specify the native HTML `<dialog>` or Radix/HeadlessUI Dialog primitive to automatically guarantee `Escape` closing, focus trapping, and `aria-modal="true"`.*

---

## 3. State Placement & Data Flow Architecture

Where state lives determines how maintainable the frontend will remain.

### The State Hierarchy:
1. **URL State (Query Params / Router)**:
   - For pagination, active filters, search keywords, selected tabs, and modals.
   - *Advantage*: Shareable links, working browser back/forward buttons, zero state synchronization bugs.
   - *Smell in Plan*: Creating a Redux/Zustand slice just to track `selectedTab` or `searchQuery`.
2. **Local Component State (`useState`, `useReducer`, `ref`)**:
   - For transient input values, hover states, toggles confined to one component subtree.
3. **Server Cache State (React Query / TanStack Query, SWR, RTK Query)**:
   - For asynchronous server data. Handles caching, deduplication, background revalidation, loading/error states.
   - *Smell in Plan*: Writing custom `useEffect` fetchers with manual `isLoading`/`error` variables.
4. **Global Client Store (Zustand, Pinia, Redux)**:
   - Reserved strictly for truly global app state (authenticated session, theme mode, global notifications cart).

### Typical Diagnostic Finding:
> *The plan proposes storing search keyword and page filters inside a global Zustand store. Remediation: Store search filters in URL search parameters (`?q=...&page=...`) using `useSearchParams`. This enables deep linking and standard browser history navigation without global store bloat.*

---

## 4. Performance & Core Web Vitals (CWV)

Plans that ignore frontend performance produce slow Largest Contentful Paint (LCP) and Cumulative Layout Shift (CLS).

### Investigative Checklist:
- **Code Splitting & Heavy Dependencies**: If adding rich text editors (TipTap, Monaco), charts (Chart.js, Recharts), or PDF viewers, does the plan specify dynamic imports (`next/dynamic`, `React.lazy`)?
- **Layout Shift Prevention (CLS)**: Do image containers, video players, and dynamic banners have defined aspect ratios or skeleton placeholders while loading?
- **Hydration & Rendering Boundaries**: In SSR/RSC environments (Next.js App Router, Nuxt), does the plan keep components as Server Components by default, pushing `'use client'` only to leaf interactive controls?
