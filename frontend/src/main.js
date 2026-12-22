import { createApp } from 'vue'
import App from './App.vue'
import RecorderBarApp from './RecorderBarApp.vue'
import './styles/themes.css'
import './styles/global.css'

// 同一个前端被两个 WebView 窗口加载：
// 主窗口走完整 App；recorder-bar 窗口只挂载悬浮控制条
const isBarWindow = window.location.hash === '#/recorder-bar'
createApp(isBarWindow ? RecorderBarApp : App).mount('#app')
