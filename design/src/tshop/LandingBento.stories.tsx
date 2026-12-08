import type { Meta, StoryObj } from '@storybook/react-vite'

import { LandingBento } from './LandingBento.tsx'

const STORYBOOK_LIVE_DEMO_URL = 'https://tshop.dev/demo/'

const meta = {
  title: 'Landing Page/Concept 3 — Editorial Bento',
  component: LandingBento,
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
} satisfies Meta<typeof LandingBento>

export default meta

type Story = StoryObj<typeof meta>

/** Asymmetric bento hero pairing the Orange App Icon card side-by-side with the interactive demo player. */
export const Day: Story = {}

/** Night mode — high-contrast editorial bento cards on the dark pinstriped canvas. */
export const Night: Story = {
  args: { mode: 'night' },
}

/** Safari view — demo play button omitted cleanly while keeping the screenshot & layout balanced. */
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
