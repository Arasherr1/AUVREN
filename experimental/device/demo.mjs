import { experiment } from './client.mjs'
import { topics } from './model.mjs'

const byId = (id) => globalThis.document.getElementById(id)
const topic = byId('topic'),
  consent = byId('opt-in'),
  submit = byId('run')
const labels = {
  blocked: 'Enable the experiment first.',
  checking: 'Checking compatibility…',
  unsupported: 'This device does not meet the experiment requirements.',
  initializing: 'Loading the local runtime…',
  generating: 'Generating on device…',
  complete: 'On-device AI · SmolLM2 135M · Experimental',
  rejected: 'Output did not pass validation. Use the definition above.',
  unavailable: 'The model is unavailable. Use the definition above.',
  cancelled: 'Cancelled.',
  removed: 'Local model files removed.',
  timeout: 'Timed out. Use the definition above.',
}
const test = experiment((data) => {
  const progress = byId('progress')
  progress.hidden = data.state !== 'loading'
  if (!progress.hidden) {
    progress.value = (100 * data.loaded) / data.size
    byId('status').textContent =
      (data.cached ? 'Checking ' : 'Downloading ') + data.file + ' · ' + Math.floor(progress.value) + '%'
  } else byId('status').textContent = labels[data.state]
  byId('answer').textContent = data.text ?? ''
})
byId('definition').textContent = topics[topic.value]
topic.onchange = () => {
  test.cancel()
  byId('definition').textContent = topics[topic.value]
}
consent.onchange = () => {
  submit.disabled = !consent.checked
  if (!consent.checked) test.cancel()
}
submit.onclick = () => test.run(topic.value, consent.checked)
byId('cancel').onclick = test.cancel
byId('remove').onclick = () => {
  consent.checked = false
  submit.disabled = true
  test.remove()
}
globalThis.addEventListener('pagehide', test.cancel)
