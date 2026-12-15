// Keep gesture navigation while suppressing the ordinary Save Image controls.
(() => {
  const preventMediaSave = event => {
    if (event.target.closest?.('img,canvas,.swiper-wrap,.catalog-zoom-stage,.sample-hero,#slide,#scene')) {
      event.preventDefault();
    }
  };
  document.addEventListener('contextmenu', preventMediaSave, true);
  document.addEventListener('dragstart', preventMediaSave, true);
})();
