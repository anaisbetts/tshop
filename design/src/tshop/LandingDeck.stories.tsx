import type { Meta, StoryObj } from '@storybook/react-vite'

import { LandingDeck } from './LandingDeck.tsx'

const STORYBOOK_LIVE_DEMO_URL = 'https://tshop.dev/demo/'

const meta = {
  title: 'Landing Page/Concept 2 - Handheld Deck',
  component: LandingDeck,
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
} satisfies Meta<typeof LandingDeck>

export default meta

type Story = StoryObj<typeof meta>

/** Hardware-inspired layout framing the interactive demo inside an AYN Thor dual-screen clamshell. */
export const Day: Story = {}

/** Night mode - matte black AYN Thor clamshell on the dark pinstriped canvas. */
export const Night: Story = {
  args: { mode: 'night' },
}

/** Safari view - the "Launch Live Demo" overlay button is omitted inside the Thor top screen. */
export const SafariNoDemoButton: Story = {
  args: { forceSafari: true },
}

/** Mobile portrait layout - compact clamshell framing so the 16:9 top screen stays crisp and full-width. */
export const MobileDay: Story = {
  args: { viewport: 'mobile' },
}

/** Mobile portrait layout in Night mode. */
export const MobileNight: Story = {
  args: { mode: 'night', viewport: 'mobile' },
}
