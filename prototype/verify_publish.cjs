const { chromium } = require('playwright-core')
const path = require('path')
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const OUT = 'D:/工作/协助/rust-recordly/prototype/shots'
const fs = require('fs')
fs.mkdirSync(OUT, { recursive: true })

;(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()) })

  await page.goto('http://localhost:5199/', { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1200)

  // 进入编辑器（从首页进入，或直接路由）
  const url = page.url()
  if (!/editor/.test(url)) {
    // 找“进入编辑器/打开项目”类入口
    const enter = page.locator('button, a').filter({ hasText: /编辑器|打开|进入|新建项目|继续/ }).first()
    if (await enter.count()) {
      await enter.click().catch(() => {})
      await page.waitForTimeout(800)
    }
  }
  console.log('当前 URL:', page.url())

  // 若仍在首页，尝试通过 hash 路由直达
  if (!/editor/.test(page.url())) {
    await page.goto('http://localhost:5199/#/editor', { waitUntil: 'domcontentloaded' }).catch(() => {})
    await page.evaluate(() => { location.hash = '#/editor' }).catch(() => {})
    await page.waitForTimeout(800)
    console.log('hash 直达后 URL:', page.url())
  }

  // 1) 找到发布按钮并点击
  const pubBtn = page.locator('button').filter({ hasText: '发布' }).first()
  console.log('发布按钮存在:', await pubBtn.count() > 0)
  await pubBtn.click()
  await page.waitForTimeout(500)
  const panelVisible = await page.locator('.publish-panel').count()
  console.log('面板打开:', panelVisible > 0)
  await page.screenshot({ path: path.join(OUT, '01-panel-open.png') })

  // 2) 各分区交互
  await page.locator('.pub-mode').filter({ hasText: '创建分享链接' }).click()
  await page.waitForTimeout(200)
  await page.locator('.pub-mode').filter({ hasText: '保存到设备' }).click()
  await page.waitForTimeout(200)
  await page.locator('.seg-btn').filter({ hasText: 'GIF' }).click()
  await page.waitForTimeout(200)
  const encDisabled = await page.locator('.seg-btn:disabled').count()
  console.log('GIF 模式下编码禁用按钮数:', encDisabled)
  await page.locator('.seg-btn').filter({ hasText: 'MP4' }).click()
  // 高级开关：关闭 -> QHD/4K 应隐藏
  const before = await page.locator('.pub-cell').count()
  await page.locator('.adv-toggle').click()
  await page.waitForTimeout(200)
  const after = await page.locator('.pub-cell').count()
  console.log(`高级关闭前后分辨率档数: ${before} -> ${after} (应减少)`)
  await page.locator('.adv-toggle').click()
  await page.waitForTimeout(200)
  // 选 4K 与帧率 60
  await page.locator('.pub-cell').filter({ hasText: '3840' }).click()
  await page.locator('.seg-btn').filter({ hasText: '60' }).filter({ hasText: /^60$/ }).first().click().catch(() => {})
  await page.locator('.pub-seg .seg-btn').filter({ hasText: '画质' }).click()
  await page.screenshot({ path: path.join(OUT, '02-configured.png') })

  // 3) 导出模拟
  await page.locator('.pub-export').click()
  await page.waitForTimeout(500)
  const running = await page.locator('.pub-export.running').count()
  console.log('导出进行中状态:', running > 0)
  await page.screenshot({ path: path.join(OUT, '03-exporting.png') })
  await page.waitForTimeout(2500)
  const doneText = await page.locator('.pub-export').innerText()
  console.log('导出完成后按钮文本:', doneText.trim())
  await page.screenshot({ path: path.join(OUT, '04-done.png') })

  // 4) 点击遮罩关闭
  await page.locator('.pub-mask').click({ position: { x: 40, y: 400 } })
  await page.waitForTimeout(400)
  console.log('遮罩关闭后面板存在:', await page.locator('.publish-panel').count() > 0)
  await page.screenshot({ path: path.join(OUT, '05-closed.png') })

  console.log('ERRORS:', errors.length ? errors.slice(0, 6).join(' | ') : 'none')
  await browser.close()
})().catch(e => { console.error('FATAL', e.message); process.exit(1) })
