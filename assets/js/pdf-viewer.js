import * as pdfjsLib from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs';

async function render(box) {
  const url = box.dataset.src;
  const pdf = box._pdf || (box._pdf = await pdfjsLib.getDocument(url).promise);
  const width = box.clientWidth;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  box.innerHTML = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: (width / base.width) * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    canvas.style.cssText = 'width:100%;height:auto;display:block;margin:0 0 6px;';
    box.appendChild(canvas);
    if (i === 1 && box.dataset.fit) {   // window slightly taller than one page
      box.style.maxHeight = 'none';
      box.style.height = Math.round(canvas.clientHeight * parseFloat(box.dataset.fit)) + 'px';
    }
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  }
}

const boxes = [...document.querySelectorAll('.pdf-viewer')];
boxes.forEach(box => {
  box._w = box.clientWidth;
  render(box).catch(() => {
    box.innerHTML = '<p style="padding:.5em;">Could not load the preview. <a href="' +
      box.dataset.src + '">Open the PDF</a></p>';
  });
});

let t;
window.addEventListener('resize', () => {
  clearTimeout(t);
  t = setTimeout(() => boxes.forEach(box => {
    if (Math.abs(box.clientWidth - box._w) > 40) { box._w = box.clientWidth; render(box); }
  }), 300);
});
