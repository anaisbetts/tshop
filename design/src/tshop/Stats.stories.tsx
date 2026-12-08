import type { Meta, StoryObj } from '@storybook/react-vite'

import { Stats } from './Stats.tsx'
import { STATS_EMPTY, STATS_LOW_VOLUME, STATS_SAMPLE } from './statsData.ts'

const meta = {
  title: 'Public Stats/Full Page',
  component: Stats,
  parameters: { layout: 'fullscreen' },
  args: {
    mode: 'day',
    viewport: 'desktop',
    dataset: STATS_SAMPLE,
    initialCategory: 'All',
    initialChartMode: 'downloads',
    initialExpandedId: null,
    initialFailureTab: 'reasons',
    initialRawTab: 'weekly',
  },
  argTypes: {
    mode: { control: 'inline-radio', options: ['day', 'night'] },
    viewport: { control: 'inline-radio', options: ['desktop', 'mobile'] },
    initialCategory: {
      control: 'inline-radio',
      options: ['All', 'Emulators', 'Frontends', 'Games', 'Utilities'],
    },
    initialChartMode: { control: 'inline-radio', options: ['downloads', 'failures'] },
    initialFailureTab: { control: 'inline-radio', options: ['reasons', 'builds'] },
    initialRawTab: { control: 'inline-radio', options: ['weekly', 'failures', 'json'] },
    dataset: { table: { disable: true } },
  },
} satisfies Meta<typeof Stats>

export default meta

type Story = StoryObj<typeof meta>

/** Complete public stats page in Day mode. Click any app row to inspect its versions, APK variants, weekly history, and install failures. */
export const Day: Story = {}

/** Complete public stats page in Night mode. */
export const Night: Story = {
  args: { mode: 'night' },
}

/** Focused view of the Failed installs category: 12-week failures chart, RetroArch failure breakdown, reasons table, and failures ledger. */
export const FailedInstallsFocus: Story = {
  args: {
    initialChartMode: 'failures',
    initialExpandedId: 'retroarch',
    initialFailureTab: 'reasons',
    initialRawTab: 'failures',
  },
}

/** Failed installs broken down by coarse Android OS & device build info in Night mode, with SuperTuxKart expanded (storage & timeout failures). */
export const FailedInstallsByDeviceBuild: Story = {
  args: {
    mode: 'night',
    initialChartMode: 'failures',
    initialExpandedId: 'supertuxkart',
    initialFailureTab: 'builds',
    initialRawTab: 'failures',
  },
}

/** Flycast expanded: demonstrates user-choice APK variants (Vulkan vs OpenGL ES), historical superseded releases, and conflict/incompatible failures. */
export const AppExpandedMultiVariant: Story = {
  args: { initialExpandedId: 'flycast' },
}

/** PPSSPP expanded: shows an update wave across versions 1.17.1 → 1.18.1 and why updates weigh 0.25× in ranking. */
export const AppExpandedVersionRollout: Story = {
  args: { mode: 'night', initialExpandedId: 'ppsspp' },
}

/** Vita3K expanded: new app sitting at curator seed rank with <5 k-anonymity suppression on both downloads and failed installs. */
export const AppExpandedSeededSuppressed: Story = {
  args: { initialExpandedId: 'vita3k' },
}

/** Raw stats.json tab active at the bottom so visitors can verify every published download and install-failure field. */
export const RawJsonInspect: Story = {
  args: { initialRawTab: 'json' },
}

/** Narrow browser viewport — how the page looks when opened from Settings › About on a handheld or phone. */
export const MobileDay: Story = {
  args: { viewport: 'mobile', initialExpandedId: 'flycast' },
}

/** Narrow browser viewport in Night mode. */
export const MobileNight: Story = {
  args: { mode: 'night', viewport: 'mobile', initialExpandedId: 'vita3k', initialFailureTab: 'builds' },
}

/** Early-beta storefront where several download and failure counts fall below the 5-count privacy threshold and are omitted from headline totals. */
export const LowVolumeBeta: Story = {
  args: { dataset: STATS_LOW_VOLUME, initialExpandedId: 'melonds' },
}

/** Day-one storefront before any counted downloads or failed installs have been recorded. */
export const FreshLaunchEmpty: Story = {
  args: { dataset: STATS_EMPTY },
}
