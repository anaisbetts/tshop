import type { Meta, StoryObj } from '@storybook/react-vite'

import { LandingSunburst } from './LandingSunburst.tsx'

const STORYBOOK_LIVE_DEMO_URL = 'https://tshop.dev/demo/'

const meta = {
  title: 'Landing Page/Concept 1 — eShop Sunburst',
  component: LandingSunburst,
  parameters: { layout: 'fullscreen' },
  args: {
    mode: 'day',
    viewport: 'desktop',
    demoSrc: STORYBOOK_LIVE_DEMO_URL,
    forceSafari: false,
    initialDemoPlaying: false,
  },
  argTypes: {
    mode: { control: 'inline-radio', options: ['day', 'night'] },
    viewport: { control: 'inline-radio', options: ['desktop', 'mobile'] },
    forceSafari: { control: 'boolean' },
    initialDemoPlaying: { control: 'boolean' },
    demoSrc: { control: 'text' },
  },
} satisfies Meta<typeof LandingSunburst>

export default meta

type Story = StoryObj<typeof meta>

/** Full-bleed tShop Orange hero with the large glossy app icon above the fold and overlapping interactive demo player. */
export const Day: Story = {}

/** Night mode — warm sunset orange hero transitioning smoothly into the dark pinstriped canvas. */
export const Night: Story = {
  args: { mode: 'night' },
}

/** Safari view — the centered "Try it out" demo button is omitted cleanly, leaving just the crisp app screenshot. */
export const SafariNoDemoButton: Story = {
  args: { forceSafari: true },
}

/** Mobile portrait layout in Day mode. */
export const MobileDay: Story = {
  args: { viewport: 'mobile' },
}

/** Mobile portrait layout in Night mode. */
export const MobileNight: Story = {
  args: { mode: 'night', viewport: 'mobile' },
}
