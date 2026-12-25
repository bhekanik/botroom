import Foundation

public enum Copy {
  public static let productName = String(localized: "app.productName", defaultValue: "Botroom", bundle: .module)
  public static let appearance = String(localized: "settings.appearance", defaultValue: "Appearance", bundle: .module)
  public static let colorScheme = String(localized: "settings.colorScheme", defaultValue: "Color scheme", bundle: .module)
  public static let followSystem = String(localized: "settings.appearance.system", defaultValue: "Follow system", bundle: .module)
  public static let lightAppearance = String(localized: "settings.appearance.light", defaultValue: "Light", bundle: .module)
  public static let darkAppearance = String(localized: "settings.appearance.dark", defaultValue: "Dark", bundle: .module)
  public static let accent = String(localized: "settings.accent", defaultValue: "Accent", bundle: .module)
  public static let botColorAccent = String(localized: "settings.accent.bot", defaultValue: "Bot color", bundle: .module)
  public static let neutralAccent = String(localized: "settings.accent.neutral", defaultValue: "Neutral", bundle: .module)
  public static let accentDetail = String(localized: "settings.accent.detail", defaultValue: "Bot color tints your messages and the send button.", bundle: .module)
  public static let reduceMotion = String(localized: "settings.reduceMotion", defaultValue: "Reduce Motion", bundle: .module)
  public static let reduceMotionDetail = String(localized: "settings.reduceMotion.detail", defaultValue: "Keep state changes in the eyes. The system’s Reduce Motion setting always applies.", bundle: .module)
  public static func activityAnnouncement(_ bot: String, _ state: String) -> String {
    String(localized: "activity.announcement", defaultValue: "\(bot), \(state)", bundle: .module)
  }
  public static func activityState(_ state: String) -> String {
    switch state {
    case "thinking": String(localized: "activity.thinking", defaultValue: "Thinking", bundle: .module)
    case "writing": String(localized: "activity.writing", defaultValue: "Writing", bundle: .module)
    case "working", "helping": String(localized: "activity.working", defaultValue: "Working", bundle: .module)
    case "waiting", "blocked": String(localized: "activity.waiting", defaultValue: "Waiting", bundle: .module)
    case "needs-you": String(localized: "activity.needsYou", defaultValue: "Needs you", bundle: .module)
    case "done": String(localized: "activity.done", defaultValue: "Done", bundle: .module)
    case "failed": String(localized: "activity.failed", defaultValue: "Did not finish", bundle: .module)
    case "offline": String(localized: "activity.offline", defaultValue: "Offline", bundle: .module)
    case "dreaming": String(localized: "activity.dreaming", defaultValue: "Dreaming", bundle: .module)
    default: String(localized: "activity.idle", defaultValue: "Idle", bundle: .module)
    }
  }
  public static let welcomeHeading = String(localized: "welcome.heading", defaultValue: "Welcome back", bundle: .module)
  public static let welcomeFirst = String(localized: "welcome.first", defaultValue: "Welcome to Botroom", bundle: .module)
  public static let welcomeLine = String(localized: "welcome.line", defaultValue: "Sign in to your Botroom workspace.", bundle: .module)
  public static let connectHeading = String(localized: "welcome.connect.heading", defaultValue: "Connect to your Botroom server", bundle: .module)
  public static let connectLine = String(localized: "welcome.connect.line", defaultValue: "Enter the address of the Botroom server you use.", bundle: .module)
  public static let connectLineIOS = String(localized: "welcome.connect.lineIOS", defaultValue: "Enter your server address or scan a QR code from the web app.", bundle: .module)
  public static let signIn = String(localized: "welcome.submit", defaultValue: "Sign in", bundle: .module)
  public static let oneMoment = String(localized: "welcome.busy", defaultValue: "One moment…", bundle: .module)
  public static let addressLabel = String(localized: "welcome.address", defaultValue: "Server address", bundle: .module)
  public static let addressHint = String(localized: "welcome.address.hint", defaultValue: "Enter a hostname like botroom.example.com or a full https:// URL.", bundle: .module)
  public static let next = String(localized: "welcome.next", defaultValue: "Continue", bundle: .module)
  public static let change = String(localized: "welcome.change", defaultValue: "Change server", bundle: .module)
  public static let scanQRCode = String(localized: "welcome.scanQR", defaultValue: "Scan QR code", bundle: .module)
  public static let checkAgain = String(localized: "welcome.checkAgain", defaultValue: "Check again", bundle: .module)
  public static let emailLabel = String(localized: "welcome.email", defaultValue: "Email", bundle: .module)
  public static let passwordLabel = String(localized: "welcome.password", defaultValue: "Password", bundle: .module)
  public static let signInWithPasskey = String(localized: "welcome.passkey", defaultValue: "Sign in with a passkey", bundle: .module)
  public static let signedOut = String(localized: "welcome.signedOut", defaultValue: "You were signed out. Sign in to continue.", bundle: .module)

  public static let addressEmpty = String(localized: "address.empty", defaultValue: "Enter your Botroom address.", bundle: .module)
  public static let addressInvalid = String(localized: "address.invalid", defaultValue: "That doesn’t look like a web address.", bundle: .module)
  public static let addressIsEmail = String(localized: "address.email", defaultValue: "That’s an email address. Enter the Botroom server address, the one you open in your browser; your email comes next.", bundle: .module)
  public static let addressNeedsHTTPS = String(localized: "address.https", defaultValue: "Botroom needs an https:// address.", bundle: .module)
  public static let notBotroom = String(localized: "address.notBotroom", defaultValue: "That address didn’t answer like Botroom. Check it and try again.", bundle: .module)
  public static let tlsFailure = String(localized: "address.tlsFailure", defaultValue: "Couldn’t verify this server’s security certificate. Check its HTTPS setup and try again.", bundle: .module)
  public static let serverUnreachable = String(localized: "address.unreachable", defaultValue: "Can’t reach that server. Check the address, your connection, or Tailscale, then try again.", bundle: .module)
  public static let rateLimited = String(localized: "signin.rateLimited", defaultValue: "Too many tries. Wait a minute, then try again.", bundle: .module)

  public static let offline = String(localized: "connection.offline", defaultValue: "You’re offline. Botroom reconnects when you’re back.", bundle: .module)
  public static let unreachable = String(localized: "connection.unreachable", defaultValue: "Can’t reach Botroom. Check your connection or Tailscale.", bundle: .module)
  public static let reconnecting = String(localized: "connection.reconnecting", defaultValue: "Reconnecting…", bundle: .module)
  public static let updating = String(localized: "connection.updating", defaultValue: "Updating…", bundle: .module)
  public static let openTailscale = String(localized: "connection.openTailscale", defaultValue: "Open Tailscale", bundle: .module)
  public static let tryAgain = String(localized: "connection.tryAgain", defaultValue: "Try again", bundle: .module)

  public static func hello(_ name: String) -> String {
    String(localized: "home.hello", defaultValue: "Hi, \(name).", bundle: .module)
  }

  public static let botListMenu = String(localized: "roster.menu", defaultValue: "Bot list menu", bundle: .module)
  public static let markAllRead = String(localized: "roster.markAllRead", defaultValue: "Mark all as read", bundle: .module)
  public static let markAllReadFailed = String(localized: "roster.markAllRead.failed", defaultValue: "Couldn’t mark them as read.", bundle: .module)
  public static func handoffTitle(_ bot: String) -> String {
    String(localized: "waiting.handoff", defaultValue: "\(bot) in a hand-off", bundle: .module)
  }
  public static func handoffFailed(_ bot: String) -> String {
    String(localized: "waiting.handoff.failed", defaultValue: "Another bot asked \(bot) for this. The answer is in that bot’s conversation, so you can’t retry it from here.", bundle: .module)
  }
  public static let rosterEmpty = String(localized: "roster.empty", defaultValue: "A bot is a colleague with a job.", bundle: .module)
  public static let newBot = String(localized: "roster.newBot", defaultValue: "New bot", bundle: .module)
  public static let pinToTop = String(localized: "roster.pinToTop", defaultValue: "Pin to top", bundle: .module)
  public static let unpin = String(localized: "roster.unpin", defaultValue: "Unpin", bundle: .module)
  public static let pinnedSection = String(localized: "roster.pinnedSection", defaultValue: "Pinned", bundle: .module)
  public static let recentSection = String(localized: "roster.recentSection", defaultValue: "Recent", bundle: .module)
  public static let reconnectToSavePins = String(localized: "roster.reconnectToSavePins", defaultValue: "Reconnect to save pins.", bundle: .module)
  public static let signalReply = String(localized: "roster.signal.reply", defaultValue: "New reply", bundle: .module)
  public static let signalInput = String(localized: "roster.signal.input", defaultValue: "Needs your input", bundle: .module)
  public static let signalApproval = String(localized: "roster.signal.approval", defaultValue: "Needs your approval", bundle: .module)
  public static let signalFailure = String(localized: "roster.signal.failure", defaultValue: "Could not finish", bundle: .module)
  public static let rosterLoading = String(localized: "roster.loading", defaultValue: "Loading your bots…", bundle: .module)
  public static let rosterUnavailable = String(localized: "roster.unavailable", defaultValue: "Connect to Botroom to see your bots.", bundle: .module)

  public static let newMessages = String(localized: "conversation.newMessages", defaultValue: "New messages", bundle: .module)
  public static func earlierUnread(_ count: Int) -> String {
    count == 1
      ? String(localized: "conversation.earlierUnread.one", defaultValue: "1 earlier unread message", bundle: .module)
      : String(localized: "conversation.earlierUnread.many", defaultValue: "\(count) earlier unread messages", bundle: .module)
  }
  public static let unreadFailed = String(localized: "conversation.unreadFailed", defaultValue: "Could not load unread messages.", bundle: .module)

  public static func conversationEmpty(_ bot: String) -> String {
    String(localized: "conversation.empty", defaultValue: "What should \(bot) do?", bundle: .module)
  }
  public static let room = String(localized: "room.title", defaultValue: "Room", bundle: .module)
  public static let pickABot = String(localized: "conversation.pickABot", defaultValue: "Choose a bot to read its conversation.", bundle: .module)
  public static let loadEarlier = String(localized: "conversation.loadEarlier", defaultValue: "Load earlier messages", bundle: .module)
  public static let loadingEarlier = String(localized: "conversation.loadingEarlier", defaultValue: "Loading earlier messages…", bundle: .module)
  public static let jumpToLatest = String(localized: "conversation.jumpToLatest", defaultValue: "Jump to latest", bundle: .module)
  public static let conversationFailed = String(localized: "conversation.failed", defaultValue: "Couldn’t load this conversation.", bundle: .module)
  public static let today = String(localized: "conversation.today", defaultValue: "Today", bundle: .module)
  public static let yesterday = String(localized: "conversation.yesterday", defaultValue: "Yesterday", bundle: .module)

  public static let conversationCacheFailed = String(localized: "conversation.cacheFailed", defaultValue: "Couldn’t save this conversation for offline reading.", bundle: .module)

  public static let draftStorageFailed = String(localized: "conversation.draftStorageFailed", defaultValue: "Could not save your draft on this device. Keep Botroom open and try again.", bundle: .module)
  public static let retryReply = String(localized: "conversation.retryReply", defaultValue: "Retry", bundle: .module)
  public static let couldntFinish = String(localized: "conversation.couldntFinish", defaultValue: "Couldn’t finish", bundle: .module)
  public static let replyCutOff = String(localized: "conversation.replyCutOff", defaultValue: "This reply was cut off before it finished", bundle: .module)
  public static let replyOutOfTime = String(localized: "conversation.replyOutOfTime", defaultValue: "This ran out of time before it finished", bundle: .module)
  public static let startedWork = String(localized: "conversation.startedWork", defaultValue: "It had already started on this. If you retry, it’s told to check what’s done first.", bundle: .module)
  public static let failureDetails = String(localized: "conversation.failureDetails", defaultValue: "Details", bundle: .module)
  public static func recovering(_ reason: String) -> String {
    String(localized: "conversation.recovering", defaultValue: "\(reason). Trying again…", bundle: .module)
  }
  public static func earlierFailure(_ reason: String) -> String {
    String(localized: "conversation.earlierFailure", defaultValue: "An earlier try didn’t finish: \(reason)", bundle: .module)
  }
  public static let retryUnknown = String(localized: "conversation.retryUnknown", defaultValue: "Could not confirm the retry. Check to finish it.", bundle: .module)
  public static let send = String(localized: "conversation.send", defaultValue: "Send", bundle: .module)
  public static let sendAgain = String(localized: "conversation.sendAgain", defaultValue: "Send again", bundle: .module)
  public static let stop = String(localized: "conversation.stop", defaultValue: "Stop", bundle: .module)
  public static let stopping = String(localized: "conversation.stopping", defaultValue: "Stopping…", bundle: .module)
  public static let thinking = String(localized: "conversation.thinking", defaultValue: "Thinking…", bundle: .module)
  public static let sending = String(localized: "conversation.sending", defaultValue: "Sending…", bundle: .module)
  public static let steered = String(localized: "conversation.steered", defaultValue: "Sent · the bot will read this next", bundle: .module)
  public static let checkingSend = String(localized: "conversation.checkingSend", defaultValue: "Checking whether your last message went through…", bundle: .module)
  public static let notLanded = String(localized: "conversation.notLanded", defaultValue: "Your last message did not go through. It is still here to send.", bundle: .module)
  public static let mayHaveGone = String(localized: "conversation.mayHaveGone", defaultValue: "Your last message may have gone through.", bundle: .module)
  public static let couldntSend = String(localized: "conversation.couldntSend", defaultValue: "Could not send. Your message is still here.", bundle: .module)
  public static let tryStopAgain = String(localized: "conversation.tryStopAgain", defaultValue: "Try Stop again", bundle: .module)
  public static let stopUnknown = String(localized: "conversation.stopUnknown", defaultValue: "Could not tell whether it stopped.", bundle: .module)
  public static let check = String(localized: "conversation.check", defaultValue: "Check", bundle: .module)
  public static let messageTooLarge = String(localized: "conversation.messageTooLarge", defaultValue: "This message is too large. Shorten it before sending.", bundle: .module)
  public static let messageTooLong = String(localized: "conversation.messageTooLong", defaultValue: "Messages can have up to 32,000 characters.", bundle: .module)
  public static let returnToSend = String(localized: "conversation.returnToSend", defaultValue: "Return to send · Shift-Return for a new line", bundle: .module)
  public static let copyMessage = String(localized: "conversation.copyMessage", defaultValue: "Copy", bundle: .module)
  public static let readingRecord = String(localized: "conversation.readingRecord", defaultValue: "Reading the record…", bundle: .module)
  public static let howDone = String(localized: "conversation.howDone", defaultValue: "How was this done?", bundle: .module)
  public static let detailsMissing = String(localized: "conversation.detailsMissing", defaultValue: "The record is not available for this reply.", bundle: .module)
  public static let detailsFailed = String(localized: "conversation.detailsFailed", defaultValue: "Could not load the record.", bundle: .module)
  public static let model = String(localized: "conversation.model", defaultValue: "Model", bundle: .module)
  public static let modelNotRecorded = String(localized: "conversation.modelNotRecorded", defaultValue: "No model was recorded.", bundle: .module)
  public static func conversationModelLabel(_ model: String) -> String {
    String(localized: "conversation.modelLabel", defaultValue: "\(model), model for this conversation", bundle: .module)
  }
  public static let steps = String(localized: "conversation.steps", defaultValue: "Steps", bundle: .module)
  public static let approvals = String(localized: "conversation.approvals", defaultValue: "Decisions", bundle: .module)
  public static let sources = String(localized: "conversation.sources", defaultValue: "What was read", bundle: .module)
  public static let cost = String(localized: "conversation.cost", defaultValue: "Cost", bundle: .module)
  public static let noDetails = String(localized: "conversation.noDetails", defaultValue: "Nothing was recorded.", bundle: .module)
  public static let costNotRecorded = String(localized: "conversation.costNotRecorded", defaultValue: "No cost was recorded.", bundle: .module)
  public static let localCost = String(localized: "conversation.localCost", defaultValue: "Ran locally", bundle: .module)
  public static let usageRecorded = String(localized: "conversation.usageRecorded", defaultValue: "Usage was recorded without a money total.", bundle: .module)

  public static func messagePlaceholder(_ bot: String) -> String {
    String(localized: "conversation.placeholder", defaultValue: "Message \(bot)", bundle: .module)
  }
  public static func tooManyMessages(_ seconds: Int) -> String {
    String(localized: "conversation.tooMany", defaultValue: "Too many messages at once. Try again in \(seconds)s.", bundle: .module)
  }

  public static let attach = String(localized: "attachments.attach", defaultValue: "Attach and more", bundle: .module)
  public static let attachPhoto = String(localized: "attachments.attachPhoto", defaultValue: "Attach photo", bundle: .module)
  public static let takePhoto = String(localized: "attachments.takePhoto", defaultValue: "Take photo", bundle: .module)
  public static let chooseFile = String(localized: "attachments.chooseFile", defaultValue: "Choose file", bundle: .module)
  public static let uploading = String(localized: "attachments.uploading", defaultValue: "Uploading…", bundle: .module)
  public static let uploadWaiting = String(localized: "attachments.uploadWaiting", defaultValue: "Waiting to upload", bundle: .module)
  public static let uploadFailed = String(localized: "attachments.uploadFailed", defaultValue: "Not uploaded", bundle: .module)
  public static let preparingFile = String(localized: "attachments.preparingFile", defaultValue: "Preparing…", bundle: .module)
  public static let resizedToFit = String(localized: "attachments.resizedToFit", defaultValue: "Resized to fit", bundle: .module)
  public static let textShortened = String(localized: "attachments.textShortened", defaultValue: "First 16,000 characters", bundle: .module)
  public static let filesNeedWords = String(localized: "attachments.filesNeedWords", defaultValue: "Add a message to send.", bundle: .module)
  public static let filesExpired = String(localized: "attachments.filesExpired", defaultValue: "The files in that message expired. Send or clear this draft first.", bundle: .module)
  public static let fileGone = String(localized: "attachments.fileGone", defaultValue: "No longer available", bundle: .module)
  public static let cameraOff = String(localized: "attachments.cameraOff", defaultValue: "Botroom can’t use the camera", bundle: .module)
  public static let cameraOffDetail = String(localized: "attachments.cameraOffDetail", defaultValue: "Allow the camera for Botroom in Settings to take a photo here.", bundle: .module)
  public static let openSettings = String(localized: "attachments.openSettings", defaultValue: "Open Settings", bundle: .module)
  public static let cameraPhotoName = String(localized: "attachments.cameraPhotoName", defaultValue: "Photo.jpg", bundle: .module)
  public static let dropToAttach = String(localized: "attachments.dropToAttach", defaultValue: "Drop to attach", bundle: .module)
  public static func removeFile(_ name: String) -> String { String(localized: "attachments.remove", defaultValue: "Remove \(name)", bundle: .module) }
  public static func retryUpload(_ name: String) -> String { String(localized: "attachments.retry", defaultValue: "Retry \(name)", bundle: .module) }
  public static func photoNamed(_ name: String) -> String { String(localized: "attachments.photo", defaultValue: "Photo, \(name)", bundle: .module) }

  public static let settings = String(localized: "settings.title", defaultValue: "Settings", bundle: .module)
  public static let account = String(localized: "settings.account", defaultValue: "Account", bundle: .module)
  public static let about = String(localized: "settings.about", defaultValue: "About", bundle: .module)
  public static let name = String(localized: "settings.name", defaultValue: "Name", bundle: .module)
  public static let email = String(localized: "settings.email", defaultValue: "Email", bundle: .module)
  public static let address = String(localized: "settings.address", defaultValue: "Address", bundle: .module)
  public static let switchServer = String(localized: "settings.switchServer", defaultValue: "Switch server", bundle: .module)
  public static let switchServerConfirm = String(localized: "settings.switchServer.confirm", defaultValue: "Switch Botroom server?", bundle: .module)
  public static let switchServerDetail = String(localized: "settings.switchServer.detail", defaultValue: "This signs you out on this device and opens the server connection screen.", bundle: .module)
  public static let signOut = String(localized: "settings.signOut", defaultValue: "Sign out", bundle: .module)
  public static let signOutConfirm = String(localized: "settings.signOut.confirm", defaultValue: "Sign out of Botroom on this device?", bundle: .module)
  public static let signOutDetail = String(localized: "settings.signOut.detail", defaultValue: "Your drafts and everything Botroom keeps on this device are removed.", bundle: .module)
  public static let manageOnWeb = String(localized: "settings.manageOnWeb", defaultValue: "Manage in the web app", bundle: .module)
  public static let done = String(localized: "common.done", defaultValue: "Done", bundle: .module)
  public static let cancel = String(localized: "common.cancel", defaultValue: "Cancel", bundle: .module)
  public static let version = String(localized: "about.version", defaultValue: "Version", bundle: .module)
  public static let whatsNew = String(localized: "about.whatsNew", defaultValue: "What’s new in this build", bundle: .module)
  public static let acknowledgements = String(localized: "about.acknowledgements", defaultValue: "Acknowledgements", bundle: .module)

  public static let working = String(localized: "menuBar.working", defaultValue: "Working", bundle: .module)
  public static let nothingRunning = String(localized: "menuBar.nothingRunning", defaultValue: "No bot is working.", bundle: .module)
  public static func waitingFace(_ count: Int) -> String {
    String(localized: "menuBar.waitingFace", defaultValue: "Botroom, \(count) waiting", bundle: .module)
  }
  public static let messageABot = String(localized: "menuBar.messageABot", defaultValue: "Message a bot…", bundle: .module)
  public static let openBotroom = String(localized: "menuBar.openBotroom", defaultValue: "Open Botroom", bundle: .module)
  public static let signInFirst = String(localized: "menuBar.signInFirst", defaultValue: "Sign in to Botroom first.", bundle: .module)
  public static let restingFace = String(localized: "menuBar.resting", defaultValue: "Botroom, all calm", bundle: .module)
  public static func needsYouFace(_ bot: String, _ count: Int) -> String {
    String(localized: "menuBar.needsYouFace", defaultValue: "Botroom, \(bot) needs you, \(count) waiting", bundle: .module)
  }
  public static func failedFace(_ place: String, _ count: Int) -> String {
    String(localized: "menuBar.failedFace", defaultValue: "Botroom, \(place) couldn’t finish, \(count) waiting", bundle: .module)
  }
  public static func workingFace(_ bot: String) -> String {
    String(localized: "menuBar.workingFace", defaultValue: "Botroom, \(bot) is working", bundle: .module)
  }

  public static let biggerText = String(localized: "menu.biggerText", defaultValue: "Bigger Text", bundle: .module)
  public static let smallerText = String(localized: "menu.smallerText", defaultValue: "Smaller Text", bundle: .module)
  public static let openOnWeb = String(localized: "menu.openOnWeb", defaultValue: "Open Botroom on the Web", bundle: .module)

  public static let notifications = String(localized: "notifications.title", defaultValue: "Notifications", bundle: .module)
  public static let primingLine = String(localized: "notifications.priming", defaultValue: "Get told when a bot needs you.", bundle: .module)
  public static let later = String(localized: "notifications.later", defaultValue: "Later", bundle: .module)
  public static let turnOn = String(localized: "notifications.turnOn", defaultValue: "Turn on", bundle: .module)
  public static let notificationsOffInSystem = String(localized: "notifications.offInSystem", defaultValue: "Notifications are off for Botroom in the system’s Settings.", bundle: .module)
  public static let openSystemSettings = String(localized: "notifications.openSettings", defaultValue: "Open Settings", bundle: .module)
  public static let sendTest = String(localized: "notifications.sendTest", defaultValue: "Send a test", bundle: .module)
  public static let testSent = String(localized: "notifications.testSent", defaultValue: "Test sent to this device.", bundle: .module)
  public static let testFailed = String(localized: "notifications.testFailed", defaultValue: "Couldn’t send a test. Try again.", bundle: .module)
  public static let notificationsUnavailable = String(localized: "notifications.unavailable", defaultValue: "This Botroom can’t send notifications yet.", bundle: .module)
  public static let bots = String(localized: "notifications.bots", defaultValue: "Bots", bundle: .module)
  public static let mutedBotsStillShow = String(localized: "notifications.mutedStillShow", defaultValue: "The bot list still shows what waits from a bot you mute.", bundle: .module)
  public static let muteNotifications = String(localized: "roster.muteNotifications", defaultValue: "Mute notifications", bundle: .module)
  public static let unmuteNotifications = String(localized: "roster.unmuteNotifications", defaultValue: "Unmute notifications", bundle: .module)
  public static let notificationsMuted = String(localized: "roster.notificationsMuted", defaultValue: "Notifications muted", bundle: .module)
  public static func muteFailed(_ bot: String) -> String {
    String(localized: "notifications.muteFailed", defaultValue: "Couldn’t change notifications for \(bot). Try again.", bundle: .module)
  }
  public static let runOnce = String(localized: "card.runOnce", defaultValue: "Run once", bundle: .module)
  public static let dontRun = String(localized: "card.dontRun", defaultValue: "Don’t run", bundle: .module)
  public static let open = String(localized: "notifications.open", defaultValue: "Open", bundle: .module)
  public static let signInToAnswer = String(localized: "notifications.signInToAnswer", defaultValue: "Sign in to Botroom to answer.", bundle: .module)
  public static func couldntAnswer(_ bot: String) -> String {
    String(localized: "notifications.couldntAnswer", defaultValue: "Couldn’t answer. Open \(bot).", bundle: .module)
  }

  public static let updateHeading = String(localized: "update.heading", defaultValue: "Update Botroom", bundle: .module)
  public static let updateLine = String(localized: "update.line", defaultValue: "Your server needs a newer version of Botroom. Update the app to continue.", bundle: .module)
  public static let openAppStore = String(localized: "update.openAppStore", defaultValue: "Open App Store", bundle: .module)
  public static let openTestFlight = String(localized: "update.openTestFlight", defaultValue: "Open TestFlight", bundle: .module)

  public static var all: [String] {
    [conversationCacheFailed, biggerText, smallerText, appearance, colorScheme, followSystem, lightAppearance, darkAppearance, accent, botColorAccent, neutralAccent, accentDetail, readingRecord, retryReply, couldntFinish, replyCutOff, replyOutOfTime, startedWork, failureDetails, recovering("The provider is busy"), earlierFailure("The provider is busy"), retryUnknown, messageTooLarge, model, modelNotRecorded, draftStorageFailed, send, sendAgain, stop, stopping, thinking, sending, steered, checkingSend, notLanded, mayHaveGone, couldntSend, stopUnknown, tryStopAgain, check, messageTooLong, returnToSend, copyMessage, howDone, detailsMissing, detailsFailed, steps, approvals, sources, cost, noDetails, costNotRecorded, localCost, usageRecorded, messagePlaceholder("PA"), tooManyMessages(5), welcomeHeading, welcomeFirst, welcomeLine, connectHeading, connectLine, connectLineIOS, addressIsEmail, signIn, oneMoment, addressLabel, addressHint, next, change, scanQRCode, checkAgain, emailLabel, passwordLabel,
     signInWithPasskey, signedOut, addressEmpty, addressInvalid, addressNeedsHTTPS, notBotroom, tlsFailure, serverUnreachable, rateLimited, offline, unreachable, reconnecting, updating,
     openTailscale, tryAgain, hello("BK"), settings, account, about, name, email, address, switchServer, switchServerConfirm, switchServerDetail, signOut, signOutConfirm,
     signOutDetail, manageOnWeb, botListMenu, markAllRead, markAllReadFailed, handoffTitle("PA"), handoffFailed("PA"), rosterEmpty, newBot, rosterLoading, rosterUnavailable, conversationEmpty("PA"), pickABot, loadEarlier, loadingEarlier, jumpToLatest, conversationFailed, today, yesterday, done, cancel, version, whatsNew, acknowledgements, updateHeading, updateLine, openAppStore, openTestFlight,
     working, nothingRunning, waitingFace(3), messageABot, openBotroom, signInFirst, restingFace, needsYouFace("PA", 2), failedFace("PA", 1), workingFace("PA"), openOnWeb,
     conversationModelLabel("Model"),
     pinToTop, unpin, pinnedSection, recentSection, reconnectToSavePins, signalReply, signalInput, signalApproval, signalFailure,
     notifications, primingLine, later, turnOn, notificationsOffInSystem, openSystemSettings, sendTest, testSent, testFailed,
     notificationsUnavailable, bots, mutedBotsStillShow, muteNotifications, unmuteNotifications, notificationsMuted, muteFailed("PA"), runOnce, dontRun, open, signInToAnswer, couldntAnswer("PA")]
  }
}
