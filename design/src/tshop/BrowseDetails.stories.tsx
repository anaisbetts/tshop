import type { Meta, StoryObj } from '@storybook/react-vite'

import { Browse } from './Browse.tsx'

const meta = {
  title: 'tShop Theme/Browse (Details)',
  component: Browse,
  parameters: { layout: 'centered' },
  args: {
    canvas: 'thor',
    mode: 'day',
    online: true,
    view: 'details',
    initialFocus: 'dolphin',
  },
  argTypes: {
    canvas: { control: 'inline-radio', options: ['thor', 'square'] },
    mode: { control: 'inline-radio', options: ['day', 'night'] },
    view: { control: 'inline-radio', options: ['details', 'grid'] },
  },
} satisfies Meta<typeof Browse>

export default meta

type Story = StoryObj<typeof meta>

/** Explorer-style vertical scroll: category panels stacked vertically, 2-column detail tiles on Thor. */
export const Day: Story = {}

export const Night: Story = {
  args: { mode: 'night', initialFocus: 'ppsspp' },
}

/** On a near-square panel, vertical Explorer collapses cleanly to a generous 1-column list. */
export const SquareDay: Story = {
  args: { canvas: 'square', initialFocus: 'dolphin' },
}

export const SquareNight: Story = {
  args: { canvas: 'square', mode: 'night', initialFocus: 'melonds' },
}

export const UnmetCapability: Story = {
  args: { initialFocus: 'vita3k' },
}

export const SearchResults: Story = {
  args: { query: 'games', initialFocus: 'ppsspp' },
}

export const SearchNoResults: Story = {
  args: { query: 'pinball' },
}

export const SearchNoResultsNight: Story = {
  args: { query: 'pinball', mode: 'night' },
}

export const Offline: Story = {
  args: { online: false, initialFocus: 'retroarch' },
}
