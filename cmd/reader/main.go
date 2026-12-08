package main

import (
	"context"
	"log"
	"os"
	"path/filepath"

	"github.com/Wade11s/Max/frontend"
	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/ipc"
	"github.com/egoist/mygo"
)

// DataDirEnv overrides the user data directory for an isolated run.
const DataDirEnv = "MAX_READER_DATA_DIR"

func main() {
	if !mygo.App.RequestSingleInstanceLock() {
		return
	}
	mygo.SetFrontend(frontend.FS())
	service := ipc.NewService()
	reading := ipc.NewReadingService()
	agentService := ipc.NewAgentService()
	mygo.BindAs("ReaderService", service)
	mygo.BindAs("ReadingService", reading)
	mygo.BindAs("AgentService", agentService)

	ctx, cancel := context.WithCancel(context.Background())
	var reader *app.Reader

	mygo.App.WhenReady(func() {
		dir, err := dataDir()
		if err != nil {
			log.Printf("reader: data directory: %v", err)
			ipc.Configure(service, nil, err)
			ipc.ConfigureReading(reading, nil, err)
			ipc.ConfigureAgent(agentService, nil, err)
		} else if opened, err := app.Open(ctx, dir); err != nil {
			log.Printf("reader: open: %v", err)
			ipc.Configure(service, nil, err)
			ipc.ConfigureReading(reading, nil, err)
			ipc.ConfigureAgent(agentService, nil, err)
		} else {
			reader = opened
			report, err := reader.Start(ctx)
			if err != nil {
				log.Printf("reader: start: %v", err)
				ipc.Configure(service, nil, err)
				ipc.ConfigureReading(reading, nil, err)
				ipc.ConfigureAgent(agentService, nil, err)
			} else {
				log.Printf("reader: ready dir=%s interrupted_tasks=%d removed_blobs=%d removed_temps=%d requeued=%d resumed_tasks=%d",
					dir, report.InterruptedTasks, report.RemovedBlobs, report.RemovedTemps, report.Requeued, report.ResumedTasks)
				ipc.Configure(service, reader, nil)
				ipc.ConfigureReading(reading, reader, nil)
				ipc.ConfigureAgent(agentService, reader, nil)
			}
		}
		mygo.NewWindow(mygo.WindowOptions{
			Title:     "Reader",
			URL:       "/",
			Width:     1320,
			Height:    880,
			MinWidth:  960,
			MinHeight: 640,
			// The page draws its own title bar: the sidebar and page header are drag
			// regions, and the body's translucent sidebar tint shows the vibrancy.
			TitleBarStyle:        mygo.TitleBarHiddenInset,
			TrafficLightPosition: &mygo.Point{X: 18, Y: 18},
			Transparent:          true,
			Vibrancy:             mygo.VibrancySidebar,
			// The canvas token pair; node tools/design/tokens.mjs --hex prints it.
			BackgroundColor: "light-dark(#ffffff, #07080a)",
		})
	})

	err := mygo.App.Run()
	cancel()
	if reader != nil {
		if closeErr := reader.Close(); closeErr != nil {
			log.Printf("reader: close: %v", closeErr)
		}
	}
	if err != nil {
		log.Fatal(err)
	}
}

func dataDir() (string, error) {
	if dir := os.Getenv(DataDirEnv); dir != "" {
		return filepath.Abs(dir)
	}
	return mygo.App.Path(mygo.PathUserData)
}
