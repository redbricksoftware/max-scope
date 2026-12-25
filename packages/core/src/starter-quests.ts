import type { Quest } from './types';

export const STARTER_QUESTS: readonly Quest[] = [
  {
    id: 'kitchen-lab',
    title: 'Kitchen Lab',
    description: 'Discover hidden crystals, tiny air bubbles, and surprising patterns in everyday foods.',
    badgeEmoji: '🧂',
    badgeLabel: 'Kitchen Explorer',
    builtIn: true,
    steps: [
      {
        id: 'kitchen-crystals',
        prompt: 'Find salt or sugar crystals up close',
        hint: 'Sprinkle a tiny pinch on dark paper so the shiny cube or block shapes stand out.'
      },
      {
        id: 'kitchen-pores',
        prompt: 'Inspect the tiny holes in bread or a clean kitchen sponge',
        hint: 'Hold the microscope steady just above the surface and adjust focus until the pore edges look sharp.'
      },
      {
        id: 'kitchen-spice',
        prompt: 'Zoom in on pepper or another dried spice',
        hint: 'Try crushed black pepper, cinnamon, or oregano and look for rough bumps or colorful flakes.'
      },
      {
        id: 'kitchen-peel',
        prompt: 'Examine the dimpled skin of a citrus fruit or apple peel',
        hint: 'Look closely at the tiny round pits or waxy shine on the outside of the fruit.'
      }
    ]
  },
  {
    id: 'backyard-plants',
    title: 'Backyard & Plants',
    description: 'Explore leaf highways, flower structures, rough tree bark, and tiny grains of earth.',
    badgeEmoji: '🌿',
    badgeLabel: 'Nature Detective',
    builtIn: true,
    steps: [
      {
        id: 'plants-veins',
        prompt: 'Find branching veins on a leaf',
        hint: 'Flip the leaf upside down for even clearer raised veins and try shining light from the side.'
      },
      {
        id: 'plants-flower',
        prompt: 'Zoom in on a flower petal or center pollen',
        hint: 'Focus gently on the fuzzy yellow center or the soft ridges along a colorful petal.'
      },
      {
        id: 'plants-bark',
        prompt: 'Inspect the rough ridges of tree bark or a twig',
        hint: 'Look for tiny cracks, scaly layers, or colorful patches of lichen growing on the surface.'
      },
      {
        id: 'plants-soil',
        prompt: 'Compare grains of sand, soil, or small pebbles',
        hint: 'Place a small pinch on white paper so you can spot shiny quartz specks and dark bits of plant matter.'
      }
    ]
  },
  {
    id: 'everyday-materials',
    title: 'Everyday Materials',
    description: 'See how clothes, paper, coins, and fasteners are actually built at high magnification.',
    badgeEmoji: '🧵',
    badgeLabel: 'Materials Scout',
    builtIn: true,
    steps: [
      {
        id: 'materials-fabric',
        prompt: 'Inspect the woven threads in clothing or a towel',
        hint: 'Pull the fabric flat and look for criss-crossing loops or fuzzy twisted fibers.'
      },
      {
        id: 'materials-paper',
        prompt: 'Look closely at torn paper fibers',
        hint: 'Tear a small strip of notebook paper or a tissue and focus right along the fuzzy edge.'
      },
      {
        id: 'materials-coin',
        prompt: 'Examine the ridges or engraving on a coin',
        hint: 'Tilt the microscope light slightly to reveal raised letters, scratches, and edge grooves.'
      },
      {
        id: 'materials-velcro',
        prompt: 'Find the hooks or fuzzy loops on Velcro (hook-and-loop tape)',
        hint: 'Check the stiff side first to spot the rows of tiny curved plastic hooks!'
      }
    ]
  },
  {
    id: 'print-craft',
    title: 'Print & Craft',
    description: 'Uncover the secret dots, layers, and textures hiding inside books, pencils, and craft supplies.',
    badgeEmoji: '🎨',
    badgeLabel: 'Print Investigator',
    builtIn: true,
    steps: [
      {
        id: 'craft-ink-dots',
        prompt: 'Find tiny printed ink dots on a book, magazine, or box',
        hint: 'Look at a solid colored area or photo—many printers mix cyan, magenta, yellow, and black dots!'
      },
      {
        id: 'craft-graphite',
        prompt: 'Zoom in on a pencil line drawn on paper',
        hint: 'Shade a dark patch with a graphite pencil and notice the silvery flakes catching the light.'
      },
      {
        id: 'craft-yarn',
        prompt: 'Inspect twisted thread, yarn, or string',
        hint: 'Focus on a frayed end to count how many smaller strands are twisted together.'
      },
      {
        id: 'craft-cardboard',
        prompt: 'Look at the cut edge of corrugated cardboard',
        hint: 'Aim the lens straight at the side edge to see the wavy middle layer sandwiched between flat sheets.'
      }
    ]
  }
];
