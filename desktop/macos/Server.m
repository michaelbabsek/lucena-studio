#import "Server.h"

@implementation Server {
  NSTask *_task;
  NSPipe *_input;
  dispatch_semaphore_t _ended;
}

+ (NSURL *)logFile {
  NSURL *library = [NSFileManager.defaultManager URLsForDirectory:NSLibraryDirectory inDomains:NSUserDomainMask].firstObject;
  return [library URLByAppendingPathComponent:@"Logs/Lucena Trainer.log"];
}

/// Holds the messages of the current run only.
static NSFileHandle *OpenLog(void) {
  NSURL *file = Server.logFile;
  NSFileManager *files = NSFileManager.defaultManager;
  [files createDirectoryAtURL:file.URLByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
  [files createFileAtPath:file.path contents:nil attributes:@{NSFilePosixPermissions : @0600}];
  return [NSFileHandle fileHandleForWritingAtPath:file.path] ?: NSFileHandle.fileHandleWithNullDevice;
}

/// Accepts only an address of this machine.
static NSURL *AddressIn(NSString *line) {
  NSRange found = [line rangeOfString:@"http://127\\.0\\.0\\.1:[0-9]+$" options:NSRegularExpressionSearch];
  return found.location == NSNotFound ? nil : [NSURL URLWithString:[line substringWithRange:found]];
}

- (void)start {
  NSTask *task = [[NSTask alloc] init];
  task.executableURL = [NSBundle.mainBundle URLForAuxiliaryExecutable:@"lucena-server"];
  task.arguments = @[ @"--desktop", @"--port", @"0" ];
  NSPipe *input = [NSPipe pipe];
  NSPipe *output = [NSPipe pipe];
  task.standardInput = input;
  task.standardOutput = output;
  task.standardError = OpenLog();

  __weak Server *weakSelf = self;
  NSMutableData *pending = [NSMutableData data];
  output.fileHandleForReading.readabilityHandler = ^(NSFileHandle *handle) {
    NSData *chunk = handle.availableData;
    if (chunk.length == 0) {
      handle.readabilityHandler = nil;
      return;
    }
    [pending appendData:chunk];
    NSData *newline = [NSData dataWithBytes:"\n" length:1];
    for (NSRange end; (end = [pending rangeOfData:newline options:0 range:NSMakeRange(0, pending.length)]).location != NSNotFound;) {
      NSString *line = [[NSString alloc] initWithData:[pending subdataWithRange:NSMakeRange(0, end.location)]
                                             encoding:NSUTF8StringEncoding];
      [pending replaceBytesInRange:NSMakeRange(0, NSMaxRange(end)) withBytes:NULL length:0];
      NSURL *address = AddressIn(line ?: @"");
      if (address != nil) {
        dispatch_async(dispatch_get_main_queue(), ^{
          Server *server = weakSelf;
          if (server != nil && server->_task == task && server.onAddress != nil) {
            server.onAddress(address);
          }
        });
      }
    }
  };

  dispatch_semaphore_t ended = dispatch_semaphore_create(0);
  task.terminationHandler = ^(NSTask *done) {
    dispatch_semaphore_signal(ended);
    dispatch_async(dispatch_get_main_queue(), ^{
      Server *server = weakSelf;
      if (server != nil && server->_task == done) {
        server->_task = nil;
        [server fail:[NSString stringWithFormat:NSLocalizedString(@"server.ended", nil), done.terminationStatus]];
      }
    });
  };

  NSError *error;
  if (![task launchAndReturnError:&error]) {
    [self fail:error.localizedDescription];
    return;
  }
  _task = task;
  _input = input;
  _ended = ended;
}

- (void)fail:(NSString *)reason {
  if (self.onFailure != nil) {
    self.onFailure(reason);
  }
}

- (void)stop {
  NSTask *task = _task;
  if (task == nil) {
    return;
  }
  // From here on its end is no failure.
  _task = nil;
  [_input.fileHandleForWriting closeAndReturnError:nil];
  if (dispatch_semaphore_wait(_ended, dispatch_time(DISPATCH_TIME_NOW, 8 * NSEC_PER_SEC)) != 0) {
    kill(task.processIdentifier, SIGKILL);
  }
}

@end
