(function () {
  // Captures the frame on screen from YouTube's player, at the size the video is playing.
  function problem(title, message) {
    return Object.assign(new Error(message), { code: "SCREENSHOT", title });
  }

  function currentVideo() {
    let best = null;
    let bestArea = 0;
    document.querySelectorAll("#movie_player video, #shorts-player video, ytd-player video").forEach((video) => {
      const rect = video.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = video;
      }
    });
    return best;
  }

  function clock(seconds) {
    const total = Math.max(0, Math.floor(seconds || 0));
    const pad = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const rest = `${pad(Math.floor((total % 3600) / 60))}m${pad(total % 60)}s`;
    return hours ? `${hours}h${rest}` : rest;
  }

  // Draws at once, so the picture is the moment of the click. Encoding can wait.
  function captureFrame() {
    const video = currentVideo();
    if (!video) throw problem("No video here", "Piko couldn’t find the player.");
    const player = video.closest(".html5-video-player");
    if (player && player.classList.contains("ad-showing")) {
      throw problem("An ad is playing", "Take the screenshot once your video is back.");
    }
    if (video.mediaKeys) throw problem("This video is protected", "YouTube doesn’t allow screenshots of it.");
    if (video.readyState < 2 || !video.videoWidth) throw problem("The video hasn’t loaded", "Play it for a moment, then try again.");

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const time = video.currentTime;
    canvas.getContext("2d").drawImage(video, 0, 0);

    return {
      height: canvas.height,
      time,
      label: clock(time),
      width: canvas.width,
      toBlob: () =>
        new Promise((resolve, reject) => {
          const fail = () => reject(problem("This video is protected", "YouTube doesn’t allow screenshots of it."));
          try {
            canvas.toBlob((blob) => (blob ? resolve(blob) : fail()), "image/png");
          } catch (error) {
            fail();
          }
        })
    };
  }

  window.IgBulkYouTubeFrame = { captureFrame, clock };
})();
