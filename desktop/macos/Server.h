#import <Cocoa/Cocoa.h>

NS_ASSUME_NONNULL_BEGIN

/// The bundled server as a child process. It listens on a free port of 127.0.0.1 and ends when the pipe to its
/// standard input closes, so it cannot outlive the app. All blocks run on the main queue.
@interface Server : NSObject

/// The address of the page. Called again with a new one when the program that was already running has ended and the
/// own server takes its place.
@property(nonatomic, copy, nullable) void (^onAddress)(NSURL *address);
/// The server ended without being asked to.
@property(nonatomic, copy, nullable) void (^onFailure)(NSString *reason);
@property(class, nonatomic, readonly) NSURL *logFile;

- (void)start;
/// Closes the pipe and waits until the process has ended.
- (void)stop;

@end

NS_ASSUME_NONNULL_END
