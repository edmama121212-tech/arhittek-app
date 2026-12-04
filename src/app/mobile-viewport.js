(() => {
  if (!window.matchMedia?.('(pointer: coarse), (any-pointer: coarse)').matches) return;

  const options = {capture:true, passive:false};
  const preventZoom = event => {
    if (event.cancelable) event.preventDefault();
  };
  const preventPinch = event => {
    if (event.touches?.length > 1) preventZoom(event);
  };

  // WebKit can ignore the scale limit in the viewport tag.
  document.addEventListener('gesturestart', preventZoom, options);
  document.addEventListener('gesturechange', preventZoom, options);
  document.addEventListener('touchstart', preventPinch, options);
  document.addEventListener('touchmove', preventPinch, options);
})();
