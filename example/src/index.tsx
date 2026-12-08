import { registerApp } from 'nitro-ui-renderer'
import { App } from './App'
import { Showcase } from './Showcase'

// 'gallery' shows every chart type; 'live' is the streaming dashboard demo.
const SCREEN = 'gallery' as 'gallery' | 'live'

registerApp(SCREEN === 'live' ? Showcase : App)
