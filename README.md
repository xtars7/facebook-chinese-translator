# Facebook 中文翻译

适用于桌面 Chrome 的扩展。为 Meta Business Suite 收件箱里的 Messenger 私信和 Facebook 评论，以及 Facebook 视频和 Reels 评论显示简体中文译文。

## 本地安装

1. 在仓库首页选择 **Code → Download ZIP**，下载并解压源码。在 Chrome 打开 `chrome://extensions/`。
2. 开启「开发者模式」，点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
3. 在 Chrome 工具栏的扩展菜单中打开「Facebook 中文翻译」，点击「开启自动翻译」。Chrome 会另行询问是否允许访问 Facebook，以便自动翻译视频评论。

授权后，打开相应对话、帖子或视频评论区即可。切换对话、滚动到新的评论或展开回复时，扩展会接着处理新出现的文字。各标签页都可以暂停，也可以从扩展窗口关闭自动翻译。

只想自动翻译商务套件的 Facebook 评论时，在「收件箱 → Facebook 评论」中点击一次「开启评论自动翻译」。刷新或切换帖子后会记住这个设置。

## 按来信或每条评论的语言回复

在 Messenger 里，在「中文草稿」写回复，默认译成最近识别出的来信语言。在商务套件的 Facebook 评论里，点击对应评论下方的「用某某语回复」，默认译成该条评论的语言。核对译文后可填入原生输入框，发送由你完成。

## 权限和数据

待翻译的文字会交由 Google 的网页翻译服务处理。扩展会尝试遮蔽识别到的电话号码、邮箱和网址。姓名、地址等信息仍可能出现在待翻译的正文里。

扩展在 Chrome 本地保存设置。源码没有自建后端、账户注册、API 密钥或付费订阅。Google 网页翻译服务可能限流或改变。备用的当前视频手动翻译通过 Chrome 的临时标签页授权运行。

## 源码目录

- `manifest.json` 定义扩展权限和加载范围。
- `popup.*` 和 `preferences.js` 管理自动翻译设置。
- `inbox.js` 处理 Messenger 来信和回复草稿。
- `comments.js` 和 `comment-replies.js` 处理评论与逐条回复。
- `worker.js` 管理视频脚本注册和翻译请求。
- `translate.js` 调用翻译接口并处理联系方式遮蔽。

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
