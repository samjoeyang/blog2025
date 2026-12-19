(function () {
  function isWeChatBrowser() {
    return /micromessenger/i.test(navigator.userAgent);
  }

  document.addEventListener("DOMContentLoaded", function () {
    const wechatButtons = document.querySelectorAll("[data-share=wechat], [data-share=wechat-moments]");
    wechatButtons.forEach(function (button) {
      button.addEventListener("click", function (e) {
        e.preventDefault();
        if (isWeChatBrowser()) {
          // 微信内置浏览器，提示用户使用右上角菜单分享
          const modal = document.createElement("div");
          modal.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);display:flex;justify-content:center;align-items:center;z-index:9999;";
          modal.innerHTML = `<div style="background:white;padding:20px 30px;border-radius:8px;text-align:center;font-size:1.1rem;">请点击右上角菜单进行分享</div>`;
          modal.addEventListener("click", () => modal.remove());
          document.body.appendChild(modal);
        } else {
          // 普通浏览器，弹二维码
          const url = window.location.href;
          const qrcode = new QRCode(document.createElement("div"), {
            text: url,
            width: 128,
            height: 128
          });
          const qrcodeImg = qrcode._el.querySelector("img");
          const modal = document.createElement("div");
          modal.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);display:flex;justify-content:center;align-items:center;z-index:9999;";
          modal.innerHTML = `<div style="background:white;padding:20px;border-radius:8px;text-align:center;"><img src="${qrcodeImg.src}" style="margin-bottom:10px;"><p>请使用微信扫描二维码分享</p></div>`;
          modal.addEventListener("click", () => modal.remove());
          document.body.appendChild(modal);
        }
      });
    });
  });
})();
